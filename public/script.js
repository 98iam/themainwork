const socket = io();

// DOM Elements
const sendTab = document.getElementById('send-tab');
const receiveTab = document.getElementById('receive-tab');
const senderSection = document.getElementById('sender-section');
const receiverSection = document.getElementById('receiver-section');

const fileInput = document.getElementById('file-input');
const createRoomBtn = document.getElementById('create-room-btn');
const codeDisplay = document.getElementById('code-display');
const roomCodeEl = document.getElementById('room-code');
const senderStatus = document.getElementById('sender-status');

const roomCodeInput = document.getElementById('room-code-input');
const joinRoomBtn = document.getElementById('join-room-btn');
const receiverStatus = document.getElementById('receiver-status');
const downloadArea = document.getElementById('download-area');
const receiveProgress = document.getElementById('receive-progress');

// State
let isSender = false;
let roomId = null;
let peerConnection;
let dataChannel;
let fileReader;
let receivedBuffers = [];
let receivedBytes = 0;
let fileSize = 0;
let fileName = '';

// WebRTC Configuration (Public STUN servers)
const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
    ]
};

// UI Navigation
sendTab.addEventListener('click', () => {
    sendTab.classList.add('active');
    receiveTab.classList.remove('active');
    senderSection.classList.add('active-section');
    receiverSection.classList.remove('active-section');
});

receiveTab.addEventListener('click', () => {
    receiveTab.classList.add('active');
    sendTab.classList.remove('active');
    receiverSection.classList.add('active-section');
    senderSection.classList.remove('active-section');
});

// --- Sender Logic ---

fileInput.addEventListener('change', () => {
    if (fileInput.files.length > 0) {
        createRoomBtn.disabled = false;
    }
});

createRoomBtn.addEventListener('click', () => {
    isSender = true;
    socket.emit('create-room', (response) => {
        roomId = response.roomId;
        roomCodeEl.textContent = roomId;
        codeDisplay.classList.remove('hidden');
        createRoomBtn.classList.add('hidden');
        senderStatus.textContent = 'Waiting for receiver to join...';
    });
});

socket.on('receiver-joined', async () => {
    senderStatus.textContent = 'Receiver joined! Connecting...';
    setupPeerConnection();

    // Create Data Channel
    dataChannel = peerConnection.createDataChannel('fileTransfer');
    setupDataChannel(dataChannel);

    // Create Offer
    try {
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        socket.emit('signal', { roomId, signalData: { type: 'offer', offer } });
    } catch (err) {
        console.error('Error creating offer:', err);
    }
});

// --- Receiver Logic ---

joinRoomBtn.addEventListener('click', () => {
    const code = roomCodeInput.value;
    if (code.length === 4) {
        isSender = false;
        roomId = code;
        socket.emit('join-room', roomId, (response) => {
            if (response.success) {
                receiverStatus.textContent = 'Joined room. Waiting for sender...';
                joinRoomBtn.disabled = true;
                setupPeerConnection();
            } else {
                receiverStatus.textContent = response.error;
            }
        });
    } else {
        receiverStatus.textContent = 'Please enter a valid 4-digit code.';
    }
});

// --- Shared WebRTC Logic ---

function setupPeerConnection() {
    peerConnection = new RTCPeerConnection(rtcConfig);

    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            socket.emit('signal', { roomId, signalData: { type: 'candidate', candidate: event.candidate } });
        }
    };

    peerConnection.onconnectionstatechange = () => {
        console.log('Connection state:', peerConnection.connectionState);
    };

    if (!isSender) {
        peerConnection.ondatachannel = (event) => {
            dataChannel = event.channel;
            setupDataChannel(dataChannel);
        };
    }
}

socket.on('signal', async (data) => {
    if (!peerConnection) return;

    if (data.type === 'offer') {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        socket.emit('signal', { roomId, signalData: { type: 'answer', answer } });
    } else if (data.type === 'answer') {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
    } else if (data.type === 'candidate') {
        try {
            await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (err) {
            console.error('Error adding ICE candidate:', err);
        }
    }
});

function setupDataChannel(channel) {
    channel.onopen = () => {
        console.log('Data channel is open');
        if (isSender) {
            sendFile();
        }
    };

    channel.onmessage = (event) => {
        const data = event.data;

        // If string, it's metadata (filename, size)
        if (typeof data === 'string') {
            const metadata = JSON.parse(data);
            if (metadata.type === 'metadata') {
                fileName = metadata.name;
                fileSize = metadata.size;
                receivedBytes = 0;
                receivedBuffers = [];
                downloadArea.classList.remove('hidden');
                receiverStatus.textContent = `Receiving ${fileName}...`;
            } else if (metadata.type === 'end') {
                saveFile();
            }
        } else {
            // Binary data (file chunk)
            receivedBuffers.push(data);
            receivedBytes += data.byteLength;

            // Update progress
            const progress = (receivedBytes / fileSize) * 100;
            receiveProgress.value = progress;
        }
    };
}

// --- File Transfer Logic ---

function sendFile() {
    const file = fileInput.files[0];
    if (!file) return;

    senderStatus.textContent = `Sending ${file.name}...`;

    // Send Metadata
    dataChannel.send(JSON.stringify({
        type: 'metadata',
        name: file.name,
        size: file.size
    }));

    // Send File Chunks
    const chunkSize = 16 * 1024; // 16KB chunks
    fileReader = new FileReader();
    let offset = 0;

    fileReader.onload = (e) => {
        dataChannel.send(e.target.result);
        offset += e.target.result.byteLength;

        if (offset < file.size) {
            readSlice(offset);
        } else {
            // Finished
            dataChannel.send(JSON.stringify({ type: 'end' }));
            senderStatus.textContent = 'File sent successfully!';
        }
    };

    const readSlice = (o) => {
        const slice = file.slice(o, o + chunkSize);
        fileReader.readAsArrayBuffer(slice);
    };

    readSlice(0);
}

function saveFile() {
    receiverStatus.textContent = 'File received! Downloading...';
    const blob = new Blob(receivedBuffers);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);

    // Reset for next file?
    receivedBuffers = [];
    receivedBytes = 0;
}
