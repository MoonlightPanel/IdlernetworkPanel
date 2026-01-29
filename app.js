// ...existing code...

const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const http = require('http');
const WebSocket = require('ws');
const { spawn } = require('child_process');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

let serverProcess = null;

// Store all running server processes
const runningServers = new Map();

// WebSocket handling
wss.on('connection', (ws) => {
    // Store server ID for this connection
    let currentServerId = null;

    ws.on('message', async (message) => {
        const data = message.toString();
        console.log('WebSocket received:', data);
        
        if (data.startsWith('init:')) {
            // Initialize connection with server ID
            currentServerId = data.split(':')[1];
            // also attach to ws so other parts can find clients for this server
            ws.serverId = currentServerId;
            console.log('Server initialized with ID:', currentServerId);
            return;
        }

        if (!currentServerId) {
            ws.send('Error: Server ID not initialized');
            return;
        }

        const serverDir = path.join(__dirname, 'idlerpanel/servers', currentServerId);
        const configPath = path.join(serverDir, 'config.json');
        
        if (!fs.existsSync(configPath)) {
            ws.send(`Error: Server ${currentServerId} configuration not found`);
            return;
        }

        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        const jarPath = path.join(serverDir, 'server.jar');

        if (data === 'start') {
            console.log('Attempting to start server:', currentServerId);
            if (!runningServers.has(currentServerId)) {
                const javaArgs = [
                    `-Xms${config.memory}M`,
                    `-Xmx${config.memory}M`,
                    '-jar',
                    'server.jar'
                ];
                console.log('Starting Java with args:', javaArgs);
                console.log('Working directory:', serverDir);
                
                // Start server with configured memory
                const process = spawn('java', javaArgs, {
                    cwd: serverDir // Run in server directory
                });

                runningServers.set(currentServerId, process);
                ws.send(`Starting server with ${config.memory}MB RAM...`);

                process.stdout.on('data', (data) => {
                    const output = data.toString();
                    console.log('Server output:', output);
                    ws.send(`[Server] ${output}`);
                });

                process.stderr.on('data', (data) => {
                    const error = data.toString();
                    console.log('Server error:', error);
                    ws.send(`[Server Error] ${error}`);
                });

                process.on('close', (code) => {
                    ws.send(`Server stopped (code ${code})`);
                    runningServers.delete(currentServerId);
                });
            } else {
                ws.send('Server is already running');
            }
        } else if (data === 'stop') {
            const process = runningServers.get(currentServerId);
            if (process) {
                process.kill();
                runningServers.delete(currentServerId);
                ws.send('Server stopping...');
            } else {
                ws.send('Server is not running');
            }
        } else if (data === 'restart') {
            // Stop server if running
            const process = runningServers.get(currentServerId);
            if (process) {
                process.kill();
                runningServers.delete(currentServerId);
            }
            // Start server again
            ws.send('start');
        }
    });

    // Clean up when connection closes
    ws.on('close', () => {
        if (currentServerId && runningServers.has(currentServerId)) {
            const process = runningServers.get(currentServerId);
            process.kill();
            runningServers.delete(currentServerId);
        }
    });
});

// Helper: broadcast a message to all WS clients watching a specific serverId
function broadcastToServerClients(serverId, message) {
    wss.clients.forEach(client => {
        try {
            if (client.readyState === WebSocket.OPEN && client.serverId === serverId) {
                client.send(message);
            }
        } catch (e) {
            // ignore send errors per-client
        }
    });
}

app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));
app.set('view engine', 'ejs');
app.set('views', __dirname);

app.use(session({
    secret: 'your_secret_key',
    resave: false,
    saveUninitialized: false,
    cookie: {
        // Keep session cookie for 7 days so reloads don't lose the session immediately
        maxAge: 7 * 24 * 60 * 60 * 1000,
        httpOnly: true,
        sameSite: 'lax'
    }
}));

const upload = multer({ dest: 'idlerpanel/tmp/' });

// Middleware kiểm tra đăng nhập
function requireLogin(req, res, next) {
    if (req.session && req.session.user) {
        next();
    } else {
        res.redirect('/auth/login');
    }
}

// Trang đăng nhập
app.get('/auth/login', (req, res) => {
    const error = req.query.error === '1';
    res.render('idlerpanel/auth/login.ejs', { error });
});

// Xử lý đăng nhập
app.post('/auth/login', (req, res) => {
    const { username, password } = req.body;
    const userFile = path.join(__dirname, 'idlerpanel/users', `${username}.json`);
    if (fs.existsSync(userFile)) {
        try {
            const userData = JSON.parse(fs.readFileSync(userFile, 'utf8'));
            if (userData.password === password) {
                req.session.user = username;
                req.session.admin = userData.admin === true;
                res.redirect('/');
                return;
            }
        } catch (e) {
            // lỗi đọc file hoặc JSON
        }
    }
    res.redirect('/auth/login?error=1');
});

// Trang chính (yêu cầu đăng nhập)
app.get('/', requireLogin, (req, res) => {
    res.render('idlerpanel/panel/index.ejs', { admin: req.session.admin === true });
});

// Đăng xuất
app.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/auth/login');
    });
});

// Trang admin (yêu cầu đăng nhập)
app.get('/admin/', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        res.render('idlerpanel/admin/index.ejs', { admin: true });
    } else {
        res.redirect('/');
    }
});


// Trang admin nodes
app.get('/admin/nodes/', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        res.render('idlerpanel/admin/nodes.ejs', { admin: true });
    } else {
        res.redirect('/');
    }
});

// Trang admin servers
app.get('/admin/servers/', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        res.render('idlerpanel/admin/servers.ejs', { admin: true });
    } else {
        res.redirect('/');
    }
});


// Trang admin users
app.get('/admin/users/', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        res.render('idlerpanel/admin/users.ejs', { admin: true });
    } else {
        res.redirect('/');
    }
});

// Trang admin eggs

// API lấy danh sách user (thời gian thực)
app.get('/admin/api/users', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        const usersDir = path.join(__dirname, 'idlerpanel/users');
        let users = [];
        try {
            const files = fs.readdirSync(usersDir);
            for (const file of files) {
                if (file.endsWith('.json')) {
                    const userData = JSON.parse(fs.readFileSync(path.join(usersDir, file), 'utf8'));
                    users.push({
                        username: userData.username,
                        email: userData.email,
                        status: userData.status || 'Active',
                        createdAt: userData.createdAt || '',
                        admin: userData.admin === true
                    });
                }
            }
        } catch (e) {}
        res.json(users);
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});


// API tạo user mới (thời gian thực)
app.post('/admin/api/users', requireLogin, express.json(), (req, res) => {
    if (req.session.admin === true) {
        const { username, email, password } = req.body;
        if (!username || !email || !password) {
            return res.status(400).json({ error: 'Missing fields' });
        }
        const userFile = path.join(__dirname, 'idlerpanel/users', `${username}.json`);
        if (fs.existsSync(userFile)) {
            return res.status(409).json({ error: 'User already exists' });
        }
        const userData = {
            username,
            email,
            password,
            admin: false,
            status: 'Active',
            createdAt: new Date().toISOString().slice(0, 10)
        };
        fs.writeFileSync(userFile, JSON.stringify(userData, null, 2));
        res.json({ success: true });
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// API đổi thông tin user (email, mật khẩu, admin)
app.put('/admin/api/users/:username', requireLogin, express.json(), (req, res) => {
    if (req.session.admin === true) {
        const username = req.params.username;
        const userFile = path.join(__dirname, 'idlerpanel/users', `${username}.json`);
        if (!fs.existsSync(userFile)) {
            return res.status(404).json({ error: 'User not found' });
        }
        let userData = JSON.parse(fs.readFileSync(userFile, 'utf8'));
        const { email, password, admin } = req.body;
        if (email) userData.email = email;
        if (typeof admin !== 'undefined') userData.admin = admin;
        if (password) userData.password = password;
        fs.writeFileSync(userFile, JSON.stringify(userData, null, 2));
        res.json({ success: true });
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// API xóa user
app.delete('/admin/api/users/:username', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        const username = req.params.username;
        const userFile = path.join(__dirname, 'idlerpanel/users', `${username}.json`);
        if (!fs.existsSync(userFile)) {
            return res.status(404).json({ error: 'User not found' });
        }
        fs.unlinkSync(userFile);
        res.json({ success: true });
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});


// API tạo server mới (admin)
app.post('/admin/api/servers', requireLogin, express.json(), async(req, res) => {
    if (req.session.admin === true) {
        const {
            name,
            node = 'localhost',
            soft = 'PaperMC',
            owner,
            memory = 1024,
            cpu = 100,
            disk = 1024
        } = req.body;
        if (!name || !owner) {
            return res.status(400).json({ error: 'Missing fields' });
        }
        const serverId = Math.random().toString(36).substring(2, 10);
        const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
        if (fs.existsSync(serverDir)) {
            return res.status(409).json({ error: 'Server already exists' });
        }
        fs.mkdirSync(serverDir, { recursive: true });
        // Chọn link JAR theo loại soft
        let jarUrl = '';
        if (soft === 'PaperMC') {
            jarUrl = 'https://github.com/IdlerNetwork/ServerVersions/releases/download/server/paper.jar';
        } else if (soft === 'LeafMC') {
            jarUrl = 'https://github.com/IdlerNetwork/ServerVersions/releases/download/server/leaf.jar';
        } else if (soft === 'PoliaMC' || soft === 'FoliaMC') {
            jarUrl = 'https://github.com/IdlerNetwork/ServerVersions/releases/download/server/folia.jar';
        } else {
            jarUrl = 'https://github.com/IdlerNetwork/ServerVersions/releases/download/server/paper.jar'; // fallback
        }
        const jarPath = path.join(serverDir, 'server.jar');
        try {
            const urlModule = jarUrl.startsWith('https') ? require('https') : require('http');
            const file = fs.createWriteStream(jarPath);
            let downloadSuccess = false;
            await new Promise((resolve, reject) => {
                urlModule.get(jarUrl, response => {
                    if (response.statusCode !== 200) {
                        console.error('JAR download failed, status:', response.statusCode);
                        return reject(new Error('Failed to download JAR: ' + response.statusCode));
                    }
                    response.pipe(file);
                    file.on('finish', () => {
                        file.close(() => {
                            downloadSuccess = true;
                            resolve();
                        });
                    });
                }).on('error', err => {
                    console.error('JAR download error:', err);
                    reject(err);
                });
            }).catch(async(err) => {
                // Fallback to wget if HTTP download fails
                console.log('Trying wget fallback for JAR download...');
                const { exec } = require('child_process');
                await new Promise((resolveWget, rejectWget) => {
                    exec(`wget -O "${jarPath}" "${jarUrl}"`, (error, stdout, stderr) => {
                        if (error) {
                            console.error('wget failed:', stderr);
                            rejectWget(new Error('wget failed: ' + stderr));
                        } else {
                            downloadSuccess = true;
                            resolveWget();
                        }
                    });
                });
            });
            if (!downloadSuccess) {
                throw new Error('Failed to download JAR with both HTTP and wget');
            }
        } catch (e) {
            console.error('JAR download exception:', e);
            return res.status(500).json({ error: 'Failed to download JAR: ' + e.message });
        }
        // Tạo config.json
        const config = {
            id: serverId,
            name,
            node,
            soft,
            owner,
            memory,
            cpu,
            disk,
            status: 'Stopped',
            createdAt: new Date().toISOString().slice(0, 10)
        };
        fs.writeFileSync(path.join(serverDir, 'config.json'), JSON.stringify(config, null, 2));
        res.json({ success: true, id: serverId });
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// API lấy danh sách server (user-specific)
app.get('/api/servers', requireLogin, (req, res) => {
    const serversDir = path.join(__dirname, 'idlerpanel/servers');
    let servers = [];
    try {
        if (fs.existsSync(serversDir)) {
            const serverFolders = fs.readdirSync(serversDir);
            for (const folder of serverFolders) {
                const configPath = path.join(serversDir, folder, 'config.json');
                if (fs.existsSync(configPath)) {
                    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
                    // Chỉ trả về server của user hiện tại
                    if (config.owner === req.session.user) {
                        servers.push(config);
                    }
                }
            }
        }
    } catch (e) {}
    res.json(servers);
});

// API lấy tất cả server (admin only)
app.get('/admin/api/servers', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        const serversDir = path.join(__dirname, 'idlerpanel/servers');
        let servers = [];
        try {
            if (fs.existsSync(serversDir)) {
                const serverFolders = fs.readdirSync(serversDir);
                for (const folder of serverFolders) {
                    const configPath = path.join(serversDir, folder, 'config.json');
                    if (fs.existsSync(configPath)) {
                        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
                        servers.push(config);
                    }
                }
            }
        } catch (e) {}
        res.json(servers);
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// API cập nhật thông tin server
app.put('/admin/api/servers/:id', requireLogin, express.json(), (req, res) => {
    if (req.session.admin === true) {
        const serverId = req.params.id;
        const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
        const configPath = path.join(serverDir, 'config.json');
        if (!fs.existsSync(configPath)) {
            return res.status(404).json({ error: 'Server not found' });
        }
        let config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        const { owner, name, memory, disk, cpu, port } = req.body;
        if (owner) config.owner = owner;
        if (name) config.name = name;
        if (memory) config.memory = memory;
        if (disk) config.disk = disk;
        if (cpu) config.cpu = cpu;
        if (port) config.port = port;
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
        res.json({ success: true });
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// API xóa server
app.delete('/admin/api/servers/:id', requireLogin, (req, res) => {
    if (req.session.admin === true) {
        const serverId = req.params.id;
        const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
        if (!fs.existsSync(serverDir)) {
            return res.status(404).json({ error: 'Server not found' });
        }
        try {
            fs.rmSync(serverDir, { recursive: true, force: true });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: 'Failed to delete server' });
        }
    } else {
        res.status(403).json({ error: 'Forbidden' });
    }
});

// Trang console server
app.get('/server/:id/', requireLogin, (req, res) => {
    const serverId = req.params.id;
    res.render('idlerpanel/server/console.ejs', { serverId });
});

// Trang hiển thị file của server
app.get('/server/:id/files', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const subPath = req.query.path || '';
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const currentDir = path.join(serverDir, subPath);
    
    let files = [];
    if (fs.existsSync(currentDir)) {
        const items = fs.readdirSync(currentDir);
        files = items.map(item => {
            const itemPath = path.join(currentDir, item);
            const isDir = fs.statSync(itemPath).isDirectory();
            return isDir ? item + '/' : item;
        });
    }
    res.render('idlerpanel/server/files.ejs', { serverId, files, currentPath: subPath });
});

// API tạo file mới trong server
app.post('/server/:id/files/create-file', requireLogin, express.json(), (req, res) => {
    const serverId = req.params.id;
    const { filename, content, currentPath } = req.body;
    if (!filename) return res.status(400).json({ error: 'Missing filename' });
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const baseDir = currentPath ? path.join(serverDir, currentPath) : serverDir;
    const filePath = path.join(baseDir, filename);
    if (fs.existsSync(filePath)) return res.status(409).json({ error: 'File already exists' });
    fs.writeFileSync(filePath, content || '');
    res.json({ success: true });
});

// API tạo folder mới trong server
app.post('/server/:id/files/create-folder', requireLogin, express.json(), (req, res) => {
    const serverId = req.params.id;
    const { foldername, currentPath } = req.body;
    if (!foldername) return res.status(400).json({ error: 'Missing foldername' });
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const baseDir = currentPath ? path.join(serverDir, currentPath) : serverDir;
    const folderPath = path.join(baseDir, foldername);
    if (fs.existsSync(folderPath)) return res.status(409).json({ error: 'Folder already exists' });
    fs.mkdirSync(folderPath, { recursive: true });
    res.json({ success: true });
});

// API upload file vào server
app.post('/server/:id/files/upload', requireLogin, upload.single('file'), (req, res) => {
    const serverId = req.params.id;
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const currentPath = req.body.currentPath || '';
    const baseDir = currentPath ? path.join(serverDir, currentPath) : serverDir;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const destPath = path.join(baseDir, req.file.originalname);
    fs.renameSync(req.file.path, destPath);
    res.json({ success: true });
});

// Download a file from the server (safe, prevents path traversal)
app.get('/server/:id/files/download', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const filePathParam = req.query.path;
    if (!filePathParam) return res.status(400).send('Missing file path');
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const absFilePath = path.resolve(serverDir, filePathParam);

    // Ensure the resolved path is inside the server directory to prevent traversal
    const resolvedServerDir = path.resolve(serverDir);
    if (!absFilePath.startsWith(resolvedServerDir + path.sep) && absFilePath !== resolvedServerDir) {
        console.log('[DOWNLOAD] Invalid path (possible traversal):', absFilePath);
        return res.status(400).send('Invalid file path');
    }

    if (!fs.existsSync(absFilePath) || fs.statSync(absFilePath).isDirectory()) {
        return res.status(404).send('File not found');
    }

    res.download(absFilePath, path.basename(absFilePath), (err) => {
        if (err) {
            console.error('[DOWNLOAD] Error sending file:', err);
            if (!res.headersSent) res.status(500).send('Download failed');
        }
    });
});

app.get('/server/:id/files/edit', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const filePathParam = req.query.path;
    if (!filePathParam) return res.status(400).send('Missing file path');
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const absFilePath = path.join(serverDir, filePathParam);
    // Debug logging
    console.log('[EDIT ROUTE] filePathParam:', filePathParam);
    console.log('[EDIT ROUTE] absFilePath:', absFilePath);
    if (!fs.existsSync(absFilePath) || fs.statSync(absFilePath).isDirectory()) {
        console.log('[EDIT ROUTE] File not found:', absFilePath);
        return res.status(404).send('File not found');
    }
    let fileContent = '';
    let baseFileName = '';
    try {
        fileContent = fs.readFileSync(absFilePath, 'utf8');
        baseFileName = path.basename(filePathParam);
    } catch (e) {
        console.log('[EDIT ROUTE] Could not read file:', absFilePath, e);
        return res.status(500).send('Could not read file');
    }
    res.render('idlerpanel/server/edit.ejs', {
        serverId,
        fileName: filePathParam,
        fileContent,
        baseFileName
    });
});

app.post('/server/:id/files/edit', requireLogin, express.json(), (req, res) => {
    const serverId = req.params.id;
    const { fileName, content } = req.body;
    if (!fileName) return res.status(400).json({ error: 'Missing fileName' });
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const absFilePath = path.join(serverDir, fileName);
    if (!fs.existsSync(absFilePath) || fs.statSync(absFilePath).isDirectory()) {
        return res.status(404).json({ error: 'File not found' });
    }
    try {
        fs.writeFileSync(absFilePath, content, 'utf8');
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Could not save file' });
    }
});

// API xóa file hoặc folder trong server (an toàn, chống path traversal)
app.post('/server/:id/files/delete', requireLogin, express.json(), (req, res) => {
    const serverId = req.params.id;
    const filePathParam = req.body.path;
    if (!filePathParam) return res.status(400).json({ error: 'Missing path' });

    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const absPath = path.resolve(serverDir, filePathParam);
    const resolvedServerDir = path.resolve(serverDir);

    // Ensure the resolved path is inside the server directory to prevent traversal
    if (!absPath.startsWith(resolvedServerDir + path.sep) && absPath !== resolvedServerDir) {
        console.log('[DELETE] Invalid path (possible traversal):', absPath);
        return res.status(400).json({ error: 'Invalid file path' });
    }

    if (!fs.existsSync(absPath)) {
        return res.status(404).json({ error: 'File or folder not found' });
    }

    try {
        const stat = fs.statSync(absPath);
        if (stat.isDirectory()) {
            fs.rmSync(absPath, { recursive: true, force: true });
        } else {
            fs.unlinkSync(absPath);
        }
        res.json({ success: true });
    } catch (e) {
        console.error('[DELETE] Error deleting path:', absPath, e);
        res.status(500).json({ error: 'Failed to delete file or folder' });
    }
});

// Start a server process for a given server ID
app.post('/server/:id/start', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const configPath = path.join(serverDir, 'config.json');

    if (!fs.existsSync(configPath)) return res.status(404).json({ error: 'Server not found' });
    if (runningServers.has(serverId)) return res.status(409).json({ error: 'Server already running' });

    let config = {};
    try {
        config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (e) {
        return res.status(500).json({ error: 'Invalid server config' });
    }

    const memory = Number(config.memory) || 1024;
    const jarPath = path.join(serverDir, 'server.jar');
    if (!fs.existsSync(jarPath)) return res.status(404).json({ error: 'server.jar not found' });

    const javaArgs = ['-Xms128M', `-Xmx${memory}M`, '-jar', 'server.jar'];

    try {
        const proc = spawn('java', javaArgs, { cwd: serverDir });
        runningServers.set(serverId, proc);

        proc.stdout.on('data', (data) => {
            const text = data.toString();
            console.log(`[${serverId}] ${text}`);
            // broadcast to any connected websocket clients watching this server
            broadcastToServerClients(serverId, text);
        });
        proc.stderr.on('data', (data) => {
            const text = data.toString();
            console.error(`[${serverId} ERROR] ${text}`);
            broadcastToServerClients(serverId, `[ERROR] ${text}`);
        });
        proc.on('close', (code) => {
            console.log(`Server ${serverId} stopped (code ${code})`);
            broadcastToServerClients(serverId, `Server stopped (code ${code})`);
            runningServers.delete(serverId);
        });

        res.json({ success: true });
    } catch (e) {
        console.error('[START] Failed to start server', serverId, e);
        res.status(500).json({ error: 'Failed to start server' });
    }
});

// Stop a running server process
app.post('/server/:id/stop', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const proc = runningServers.get(serverId);
    if (!proc) return res.status(409).json({ error: 'Server is not running' });

    try {
        proc.kill();
        runningServers.delete(serverId);
        res.json({ success: true });
    } catch (e) {
        console.error('[STOP] Failed to stop server', serverId, e);
        res.status(500).json({ error: 'Failed to stop server' });
    }
});

// Restart a server process
app.post('/server/:id/restart', requireLogin, (req, res) => {
    const serverId = req.params.id;
    const proc = runningServers.get(serverId);
    const serverDir = path.join(__dirname, 'idlerpanel/servers', serverId);
    const configPath = path.join(serverDir, 'config.json');

    if (!fs.existsSync(configPath)) return res.status(404).json({ error: 'Server not found' });

    try {
        if (proc) {
            proc.kill();
            runningServers.delete(serverId);
        }

        // small delay to ensure process is terminated
        setTimeout(() => {
            let config = {};
            try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch (e) { }
            const memory = Number(config.memory) || 1024;
            const jarPath = path.join(serverDir, 'server.jar');
            if (!fs.existsSync(jarPath)) return res.status(404).json({ error: 'server.jar not found' });
            const javaArgs = ['-Xms128M', `-Xmx${memory}M`, '-jar', 'server.jar'];
            const newProc = spawn('java', javaArgs, { cwd: serverDir });
            runningServers.set(serverId, newProc);
            newProc.stdout.on('data', (data) => console.log(`[${serverId}] ${data.toString()}`));
            newProc.stderr.on('data', (data) => console.error(`[${serverId} ERROR] ${data.toString()}`));
            newProc.on('close', (code) => { console.log(`Server ${serverId} stopped (code ${code})`); runningServers.delete(serverId); });
            return res.json({ success: true });
        }, 300);
    } catch (e) {
        console.error('[RESTART] Failed for server', serverId, e);
        return res.status(500).json({ error: 'Failed to restart server' });
    }
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on http://0.0.0.0:${PORT}`);
});