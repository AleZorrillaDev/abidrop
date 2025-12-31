# Abidrop - WebRTC File Transfer

A modern, fast, and secure local file transfer application inspired by Snapdrop. Built with Node.js, WebSockets, and WebRTC.

![App Screenshot](https://via.placeholder.com/800x400?text=Abidrop+Interface+Preview)

## Features

- 🚀 **P2P Transfer**: Files go directly between devices (no server storage).
- 📡 **Local Discovery**: Automatically finds devices on the same network/server.
- 🌓 **Dark Mode**: Sleek, modern interface.
- 📱 **Cross-Platform**: Works on iOS, Android, Windows, Mac, Linux.
- 🔒 **Secure**: End-to-end encryption (native to WebRTC).

## Quick Start (Local)

1. **Install Dependencies**:

   ```bash
   npm install
   ```

2. **Start Server**:

   ```bash
   npm start
   ```

3. **Open in Browser**:
   Visit `http://localhost:3000` in multiple tabs or devices.

   > **Note**: For other devices on the LAN to connect (e.g., your phone), you must access via `http://YOUR_PC_IP:3000`. Note that WebRTC often requires HTTPS for non-localhost environments. Use a reverse proxy (like Nginx) or a tunnel (like Ngrok) for LAN testing if you encounter issues.

## Deployment Guide (Production)

To deploy on a VPS (Hostinger, DigitalOcean, etc.):

### 1. Prerequisites

- A VPS with Node.js installed (v16+ recommended).
- A domain name (e.g., `drop.yourdomain.com`).

### 2. Upload Code

Upload the project files to your server (via FTP, Git, or SCP).

### 3. Install & Build

```bash
cd /path/to/abidrop
npm install --production
```

### 4. Process Management (PM2)

Use PM2 to keep the app running in the background:

```bash
npm install -g pm2
pm2 start server.js --name abidrop
pm2 save
```

### 5. SSL/HTTPS (Crucial for WebRTC)

WebRTC requires a Secure Context (HTTPS). You should use **Nginx** as a reverse proxy with **Let's Encrypt**.

**Nginx Configuration (`/etc/nginx/sites-available/abidrop`):**

```nginx
server {
    server_name drop.yourdomain.com;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

Then run `sudo certbot --nginx -d drop.yourdomain.com` to enable HTTPS.

## Architecture

- **Signaling**: WebSocket (Node.js) exchanges connection metadata (SDP, ICE Candidates).
- **Transport**: RTCPeerConnection (WebRTC) for direct data flow.
- **NAT Traversal**: Uses public STUN servers (Google) for connectivity.
- **Topology**: Full Mesh (every client connects directly to every other client).

## License

MIT
