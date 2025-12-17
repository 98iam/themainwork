const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Store room information
const rooms = {};

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    // Sender creates a room
    socket.on('create-room', (callback) => {
        let roomId;
        // Generate a unique 4-digit code
        do {
            roomId = Math.floor(1000 + Math.random() * 9000).toString();
        } while (rooms[roomId]);

        rooms[roomId] = { sender: socket.id, receiver: null };
        socket.join(roomId);
        console.log(`Room created: ${roomId} by ${socket.id}`);
        callback({ roomId });
    });

    // Receiver joins a room
    socket.on('join-room', (roomId, callback) => {
        if (rooms[roomId] && !rooms[roomId].receiver) {
            rooms[roomId].receiver = socket.id;
            socket.join(roomId);
            console.log(`User ${socket.id} joined room ${roomId}`);

            // Notify the sender that receiver has joined
            io.to(rooms[roomId].sender).emit('receiver-joined');

            callback({ success: true });
        } else {
            callback({ success: false, error: 'Room not found or full' });
        }
    });

    // Handle signaling data (WebRTC offers, answers, candidates)
    socket.on('signal', (data) => {
        const { roomId, signalData } = data;
        // Broadcast to the other peer in the room
        socket.to(roomId).emit('signal', signalData);
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        // Find and clean up room if sender or receiver disconnects
        for (const roomId in rooms) {
            if (rooms[roomId].sender === socket.id || rooms[roomId].receiver === socket.id) {
                // Notify the other peer
                socket.to(roomId).emit('peer-disconnected');
                delete rooms[roomId];
                console.log(`Room ${roomId} closed`);
                break;
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
