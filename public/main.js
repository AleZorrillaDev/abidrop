/**
 * Abidrop - Client Logic
 */

// --- Configuration ---
const CHUNK_SIZE = 16 * 1024; // 16KB per chunk (safe/standard for WebRTC)
const STUN_SERVERS = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun3.l.google.com:19302' },
        { urls: 'stun:stun4.l.google.com:19302' }
    ]
};

// --- State ---
let myId = null;
let socket = null;
const peers = {}; // id -> { connection: RTCPeerConnection, channel: RTCDataChannel, fileBuffer: [], fileMeta: null, receivedSize: 0 }
const peerList = new Map(); // id -> info

// --- UI Elements ---
const myDeviceNameEl = document.getElementById('my-device-name');
const radarArea = document.getElementById('radar-area');
const fileInput = document.getElementById('file-input');
const toastContainer = document.getElementById('toast-container');
const fileDialog = document.getElementById('file-dialog-overlay');
const incomingFileInfo = document.getElementById('incoming-file-info');
const receiveProgressBar = document.getElementById('receive-progress');
const btnCancelReceive = document.getElementById('btn-cancel-receive');

// Temporary state for sending
let targetPeerIdForSend = null;

// --- WebSocket Setup ---
function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    socket = new WebSocket(`${protocol}//${host}`);

    socket.onopen = () => {
        showToast('Connected to signaling server');
    };

    socket.onmessage = async (event) => {
        const msg = JSON.parse(event.data);
        handleSignalingMessage(msg);
    };

    socket.onclose = () => {
        myDeviceNameEl.innerText = 'Disconnected';
        showToast('Disconnected. Reconnecting...');
        setTimeout(connectWebSocket, 3000);
    };
}

function handleSignalingMessage(msg) {
    const { type, payload, id, senderId } = msg;

    switch (type) {
        case 'my-id':
            myId = id;
            myDeviceNameEl.innerText = `ID: ${id.substr(0,4)}`;
            // Optional: Generate a random amusing name
            break;
        case 'user-list':
            updatePeerList(msg.users);
            break;
        case 'signal':
            handlePeerSignal(senderId, payload);
            break;
        default:
            console.log('Unknown message type:', type);
    }
}

// --- Peer & UI Management ---
function updatePeerList(users) {
    const currentIds = new Set(users.map(u => u.id));
    
    // Remove disconnected peers
    document.querySelectorAll('.device-node.peer').forEach(node => {
        const id = node.dataset.id;
        if (!currentIds.has(id)) {
            node.remove();
            closePeerConnection(id);
        }
    });

    // Add/Update peers
    users.forEach((user, index) => {
        if (user.id === myId) return;
        peerList.set(user.id, user);

        let node = document.querySelector(`.device-node.peer[data-id="${user.id}"]`);
        if (!node) {
            node = createPeerNode(user, index, users.length - 1); // -1 to exclude self
            radarArea.appendChild(node);
        }
    });
}

function createPeerNode(user, index, totalPeers) {
    const div = document.createElement('div');
    div.className = 'device-node peer';
    div.dataset.id = user.id;
    
    // Position circles around center
    // basic orbit logic
    const angle = (index / totalPeers) * 2 * Math.PI;
    const radius = 150; // Distance from center
    // We start from 0,0 which is top-left of container. Ideally we need relative to center.
    // CSS handles centering of Me. We can use absolute positioning relative to container center.
    // But pure JS positioning is easier for radial:
    
    // Since .radar-container is flex-center, we can just let them flow? No, radial is better.
    // Let's force absolute.
    const containerW = radarArea.offsetWidth;
    const containerH = radarArea.offsetHeight;
    const cx = containerW / 2;
    const cy = containerH / 2;
    
    const x = cx + radius * Math.cos(angle) - 50; // -50 is half width
    const y = cy + radius * Math.sin(angle) - 60; // -60 is half height
    
    div.style.left = `${x}px`;
    div.style.top = `${y}px`;

    const iconHtml = user.deviceType === 'mobile' 
        ? `<svg viewBox="0 0 24 24" width="32" height="32" stroke="currentColor" stroke-width="2" fill="none"><rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect><line x1="12" y1="18" x2="12" y2="18"></line></svg>`
        : `<svg viewBox="0 0 24 24" width="32" height="32" stroke="currentColor" stroke-width="2" fill="none"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>`;

    div.innerHTML = `
        <div class="device-icon">${iconHtml}</div>
        <div class="device-label">${user.displayName}</div>
    `;

    div.onclick = () => {
        targetPeerIdForSend = user.id;
        fileInput.click();
    };

    return div;
}

// --- WebRTC Core ---

// Initiate connection when sending files (or we can maintain persistent connections for mesh - easier for file drop is on-demand or persistent. 
// Persistent mesh is better for instant discovery. Let's lazily connect actually, or eager? 
// Eager connecting everyone is simpler for UX (instant ready). Let's do lazy on click?
// Problem with lazy: We want to know if they are connected.
// Let's do on-demand connection for the file transfer to keep it lightweight. 
// When user clicks peer -> create Offer -> wait for DataChannel -> send.

async function initiateConnection(targetId) {
    if (peers[targetId]) return peers[targetId]; // Already connected/connecting

    console.log(`Initiating connection to ${targetId}`);
    const pc = new RTCPeerConnection(STUN_SERVERS);
    const peerObj = { connection: pc, id: targetId };
    peers[targetId] = peerObj;

    // ICE Candidates
    pc.onicecandidate = (event) => {
        if (event.candidate) {
            sendSignal(targetId, { type: 'candidate', candidate: event.candidate });
        }
    };

    // Data Channel (Initiator)
    const channel = pc.createDataChannel('file-transfer');
    peerObj.channel = channel;
    setupDataChannel(channel, targetId);

    // Create Offer
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal(targetId, { type: 'offer', sdp: offer });

    return peerObj;
}

async function handlePeerSignal(senderId, payload) {
    let peerObj = peers[senderId];
    
    if (!peerObj) {
        // If we are receiving an offer, we need to create the PC
        if (payload.type === 'offer') {
            const pc = new RTCPeerConnection(STUN_SERVERS);
            peerObj = { connection: pc, id: senderId };
            peers[senderId] = peerObj;

            pc.onicecandidate = (event) => {
                if (event.candidate) {
                    sendSignal(senderId, { type: 'candidate', candidate: event.candidate });
                }
            };

            pc.ondatachannel = (event) => {
                peerObj.channel = event.channel;
                setupDataChannel(event.channel, senderId);
            };

            await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal(senderId, { type: 'answer', sdp: answer });
        }
        return;
    }

    // Existing connection handling
    const pc = peerObj.connection;
    if (payload.type === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    } else if (payload.type === 'candidate') {
        try {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch (e) {
            console.error('Error adding received ice candidate', e);
        }
    }
}

function sendSignal(targetId, payload) {
    socket.send(JSON.stringify({
        type: 'signal',
        targetId: targetId,
        payload: payload
    }));
}

function closePeerConnection(id) {
    if (peers[id]) {
        peers[id].connection.close();
        delete peers[id];
    }
}

// --- Data Channel & File Transfer ---
function setupDataChannel(channel, peerId) {
    channel.onopen = () => console.log(`DataChannel open with ${peerId}`);
    channel.onmessage = (event) => handleDataMessage(event, peerId);
}

function handleDataMessage(event, peerId) {
    const data = event.data;
    const peerObj = peers[peerId];

    // If string, it's metadata
    if (typeof data === 'string') {
        try {
            const meta = JSON.parse(data);
            if (meta.type === 'file-start') {
                peerObj.fileMeta = meta;
                peerObj.fileBuffer = [];
                peerObj.receivedSize = 0;
                
                showFileDialog(meta);
            }
        } catch (e) { }
        return;
    }

    // Binary data (ArrayBuffer)
    if (peerObj.fileMeta) {
        peerObj.fileBuffer.push(data);
        peerObj.receivedSize += data.byteLength;
        
        // Update UI
        updateProgress(peerObj.receivedSize, peerObj.fileMeta.size);

        if (peerObj.receivedSize >= peerObj.fileMeta.size) {
            saveFile(peerObj);
        }
    }
}

function showFileDialog(meta) {
    fileDialog.classList.remove('hidden');
    incomingFileInfo.innerText = `${meta.name} (${formatBytes(meta.size)})`;
    receiveProgressBar.style.width = '0%';
}

function updateProgress(received, total) {
    const percent = Math.min(100, (received / total) * 100);
    receiveProgressBar.style.width = `${percent}%`;
}

function saveFile(peerObj) {
    const blob = new Blob(peerObj.fileBuffer, { type: peerObj.fileMeta.mimeType });
    const url = URL.createObjectURL(blob);
    
    // Auto download
    const a = document.createElement('a');
    a.href = url;
    a.download = peerObj.fileMeta.name;
    a.click();
    
    // Cleanup
    URL.revokeObjectURL(url);
    peerObj.fileBuffer = [];
    peerObj.fileMeta = null;
    peerObj.receivedSize = 0;

    // Close Dialog
    setTimeout(() => {
        fileDialog.classList.add('hidden');
        showToast('File saved!');
    }, 500);
}

// --- File Sending ---
fileInput.onchange = async () => {
    if (fileInput.files.length === 0 || !targetPeerIdForSend) return;
    
    // Create an array from the FileList
    const files = Array.from(fileInput.files);
    
    // Ensure connection is ready
    const peerObj = await initiateConnection(targetPeerIdForSend);

    const waitForChannel = new Promise((resolve) => {
        if (peerObj.channel && peerObj.channel.readyState === 'open') {
            resolve();
        } else {
            const check = setInterval(() => {
                if (peerObj.channel && peerObj.channel.readyState === 'open') {
                    clearInterval(check);
                    resolve();
                }
            }, 100);
        }
    });

    await waitForChannel;

    // Send files sequentially
    for (const file of files) {
        await sendFile(file, peerObj.channel);
        // Small delay between files to ensure receiver resets state
        await new Promise(r => setTimeout(r, 500)); 
    }
    
    // Reset input so same files can be selected again if needed
    fileInput.value = '';
};

function sendFile(file, channel) {
    return new Promise((resolve) => {
        // Send Metadata
        const meta = {
            type: 'file-start',
            name: file.name,
            size: file.size,
            mimeType: file.type
        };
        channel.send(JSON.stringify(meta));
        showToast(`Sending: ${file.name}`);

        // Send Chunks
        const reader = new FileReader();
        let offset = 0;

        reader.onload = (e) => {
            channel.send(e.target.result);
            offset += e.target.result.byteLength;

            if (offset < file.size) {
                readSlice(offset);
            } else {
                console.log('File sent:', file.name);
                resolve();
            }
        };

        const readSlice = (o) => {
            const slice = file.slice(o, o + CHUNK_SIZE);
            reader.readAsArrayBuffer(slice);
        };

        readSlice(0);
    });
}


// --- Utils & Init ---
function showToast(msg) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.innerText = msg;
    toastContainer.appendChild(div);
    setTimeout(() => div.remove(), 3000);
}

function formatBytes(bytes, decimals = 2) {
    if (!+bytes) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

window.addEventListener('resize', () => {
    // Re-calculate positions if necessary
    // updatePeerList(Array.from(peerList.values()));
});

// Start
connectWebSocket();
