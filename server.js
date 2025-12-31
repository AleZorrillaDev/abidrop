const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const path = require("path");
const { v4: uuidv4 } = require("uuid");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

// Serve static files from 'public' directory
app.use(express.static(path.join(__dirname, "public")));

// Store connected clients: { socket, userAgent, ip }
const clients = new Map();

wss.on("connection", (ws, req) => {
  const clientId = uuidv4();
  const ip = req.socket.remoteAddress;
  const userAgent = req.headers["user-agent"] || "Unknown";

  // Identify device type loosely from user-agent
  let deviceType = "desktop";
  if (/mobile/i.test(userAgent)) deviceType = "mobile";

  console.log(`Client connected: ${clientId} (${deviceType})`);

  const clientInfo = {
    id: clientId,
    deviceType: deviceType,
    ip: ip, // In a real app, use this to group local peers if needed
  };

  clients.set(ws, clientInfo);

  // Send the client their own ID
  ws.send(
    JSON.stringify({
      type: "my-id",
      id: clientId,
    })
  );

  // Broadcast valid presence to others
  broadcastUserList();

  ws.on("message", (message) => {
    try {
      const data = JSON.parse(message);
      const { type, targetId, payload } = data;

      if (type === "signal") {
        // Direct signaling message routing
        const targetClient = findClientById(targetId);
        if (targetClient) {
          if (targetClient.readyState === WebSocket.OPEN) {
            targetClient.send(
              JSON.stringify({
                type: "signal",
                senderId: clientId,
                payload: payload,
              })
            );
          }
        } else {
          console.warn(`Signal target not found: ${targetId}`);
        }
      } else if (type === "update-info") {
        // Client updating their display name or status
        if (data.displayName) {
          clientInfo.displayName = data.displayName;
          clients.set(ws, clientInfo);
          broadcastUserList();
        }
      }
    } catch (error) {
      console.error("Failed to parse message:", error);
    }
  });

  ws.on("close", () => {
    console.log(`Client disconnected: ${clientId}`);
    clients.delete(ws);
    broadcastUserList();
  });

  ws.on("error", (err) => {
    console.error(`Client error ${clientId}:`, err);
  });
});

function findClientById(id) {
  for (const [ws, info] of clients.entries()) {
    if (info.id === id) return ws;
  }
  return null;
}

function broadcastUserList() {
  const activeUsers = Array.from(clients.values()).map((info) => ({
    id: info.id,
    deviceType: info.deviceType,
    displayName: info.displayName || `Device ${info.id.substr(0, 4)}`,
  }));

  const message = JSON.stringify({
    type: "user-list",
    users: activeUsers,
  });

  for (const client of clients.keys()) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

server.listen(PORT, () => {
  console.log(`Abidrop Server running on http://localhost:${PORT}`);
});
