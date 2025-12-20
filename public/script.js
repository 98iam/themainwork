const socket = io();

// DOM Elements
const fileInput = document.getElementById('file-input');
const dropZone = document.getElementById('drop-zone');
const fileLabel = document.getElementById('file-label');
const generateBtn = document.getElementById('generate-btn');

const codeResultArea = document.getElementById('code-result-area');
const generatedCodeEl = document.getElementById('generated-code');
const senderStatus = document.getElementById('sender-status');

const codeInput = document.getElementById('code-input');
const receiverBtn = document.getElementById('receiver-btn');
const downloadProgressArea = document.getElementById('download-progress-area');
const receiverStatus = document.getElementById('receiver-status');
const receiveProgressBar = document.getElementById('receive-progress-bar');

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

// --- Drag & Drop & File Selection Logic ---

dropZone.addEventListener('click', () => {
    fileInput.click();
});

dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('bg-blue-100', 'dark:bg-blue-800/30');
});

dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('bg-blue-100', 'dark:bg-blue-800/30');
});

dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('bg-blue-100', 'dark:bg-blue-800/30');

    if (e.dataTransfer.files.length > 0) {
        fileInput.files = e.dataTransfer.files;
        handleFileSelect();
    }
});

fileInput.addEventListener('change', handleFileSelect);

function handleFileSelect() {
    if (fileInput.files.length > 0) {
        const file = fileInput.files[0];
        fileLabel.textContent = file.name;
        generateBtn.disabled = false;
        generateBtn.classList.remove('opacity-50', 'cursor-not-allowed');
    }
}

// --- Sender Logic ---

generateBtn.addEventListener('click', () => {
    isSender = true;
    socket.emit('create-room', (response) => {
        roomId = response.roomId;
        generatedCodeEl.textContent = roomId;
        codeResultArea.classList.remove('hidden');
        // Disable button to prevent re-generation
        generateBtn.disabled = true;
        generateBtn.textContent = 'Code Generated';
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

receiverBtn.addEventListener('click', () => {
    const code = codeInput.value;
    if (code.length === 4) {
        isSender = false;
        roomId = code;
        socket.emit('join-room', roomId, (response) => {
            if (response.success) {
                // receiverStatus.textContent = 'Joined room. Waiting for sender...';
                receiverBtn.disabled = true;
                receiverBtn.textContent = 'Connecting...';
                setupPeerConnection();
            } else {
                alert(response.error); // Simple alert for error
            }
        });
    } else {
        alert('Please enter a valid 4-digit code.');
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

                downloadProgressArea.classList.remove('hidden');
                receiverStatus.textContent = `Receiving ${fileName}...`;
                receiveProgressBar.style.width = '0%';

            } else if (metadata.type === 'end') {
                saveFile();
            }
        } else {
            // Binary data (file chunk)
            receivedBuffers.push(data);
            receivedBytes += data.byteLength;

            // Update progress
            const progress = (receivedBytes / fileSize) * 100;
            receiveProgressBar.style.width = `${progress}%`;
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
            // Backpressure check: if buffer is full (> 64KB), wait for it to drain
            if (dataChannel.bufferedAmount > 65536) {
                dataChannel.onbufferedamountlow = () => {
                    dataChannel.onbufferedamountlow = null; // Remove listener
                    readSlice(offset);
                };
            } else {
                readSlice(offset);
            }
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
    receiveProgressBar.style.width = '100%';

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

    receiverBtn.textContent = 'Download Another File';
    receiverBtn.disabled = false;
}
