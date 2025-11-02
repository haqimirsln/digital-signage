// server.js - COMPLETE FINAL VERSION WITH ALL FEATURES
const express = require('express');
const mysql = require('mysql2/promise');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

// MySQL Database Configuration - UPDATE YOUR PASSWORD HERE!
const dbConfig = {
    host: 'localhost',
    user: 'root',
    password: '', // ⚠️ CHANGE THIS TO YOUR ACTUAL MYSQL PASSWORD!
    database: 'digital_signage11',
    multipleStatements: true
};

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir);
}

// Multer configuration for file uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/');
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage: storage,
    fileFilter: function (req, file, cb) {
        const allowedTypes = /jpeg|jpg|png|gif|mp4|webm|mov|avi/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image and video files are allowed!'));
        }
    },
    limits: {
        fileSize: 1000 * 1024 * 1024 // 1GB limit
    }
});

// Database connection
let db;

async function initializeDatabase() {
    try {
        // First, create connection without specifying database
        const tempConfig = {
            host: dbConfig.host,
            user: dbConfig.user,
            password: dbConfig.password,
            multipleStatements: true
        };
        
        let tempDb = await mysql.createConnection(tempConfig);
        
        // Create database if it doesn't exist
        await tempDb.execute(`CREATE DATABASE IF NOT EXISTS \`${dbConfig.database}\``);
        await tempDb.end();
        
        // Now connect with the database specified
        db = await mysql.createConnection(dbConfig);
        
        // Create media table with all features
        await db.execute(`
            CREATE TABLE IF NOT EXISTS media (
                id INT AUTO_INCREMENT PRIMARY KEY,
                filename VARCHAR(255) NULL,
                original_name VARCHAR(255) NULL,
                file_path VARCHAR(500) NULL,
                file_size BIGINT NULL,
                mime_type VARCHAR(100) NULL,
                display_area INT DEFAULT 1,
                content_type ENUM('file', 'youtube', 'website') DEFAULT 'file',
                url TEXT NULL,
                title VARCHAR(500) NULL,
                description TEXT NULL,
                sort_order INT DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        
        // Add missing columns for existing tables
        try {
            await db.execute(`ALTER TABLE media ADD COLUMN content_type ENUM('file', 'youtube', 'website') DEFAULT 'file'`);
        } catch (e) { /* ignore if exists */ }
        
        try {
            await db.execute(`ALTER TABLE media ADD COLUMN url TEXT NULL`);
        } catch (e) { /* ignore if exists */ }
        
        try {
            await db.execute(`ALTER TABLE media ADD COLUMN title VARCHAR(500) NULL`);
        } catch (e) { /* ignore if exists */ }
        
        try {
            await db.execute(`ALTER TABLE media ADD COLUMN description TEXT NULL`);
        } catch (e) { /* ignore if exists */ }
        
        try {
            await db.execute(`ALTER TABLE media ADD COLUMN sort_order INT DEFAULT 0`);
        } catch (e) { /* ignore if exists */ }

        // Update sort_order for existing items
        await db.execute(`UPDATE media SET sort_order = id WHERE sort_order = 0 OR sort_order IS NULL`);

        console.log('Database initialized successfully');
        console.log(`Connected to database: ${dbConfig.database}`);
    } catch (error) {
        console.error('Database initialization error:', error);
        console.log('Please check your MySQL credentials and make sure MySQL is running');
    }
}

// Helper functions for link processing
function extractYouTubeVideoId(url) {
    const patterns = [
        /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&\n?#]+)/,
        /youtube\.com\/watch\?.*v=([^&\n?#]+)/,
    ];
    
    for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) return match[1];
    }
    return null;
}

function validateUrl(url) {
    try {
        new URL(url);
        return true;
    } catch (error) {
        return false;
    }
}

function detectContentType(url) {
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
        return 'youtube';
    }
    return 'website';
}

function processYouTubeUrl(url) {
    const videoId = extractYouTubeVideoId(url);
    if (!videoId) return null;
    
    return {
        embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&loop=1&playlist=${videoId}`,
        thumbnailUrl: `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
        videoId: videoId
    };
}

// Middleware - Increased limits for large files
app.use(express.json({ limit: '1gb' }));
app.use(express.urlencoded({ extended: true, limit: '1gb' }));
app.use('/uploads', express.static('uploads'));
app.use(express.static('public'));

// Socket.IO connection handling
io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
    });
});

// API Routes

// Get all media
app.get('/api/media', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }
        
        const [rows] = await db.execute(
            'SELECT id, filename, original_name, file_size, mime_type, display_area, content_type, url, title, description, sort_order, created_at FROM media ORDER BY display_area, sort_order, created_at DESC'
        );
        res.json(rows);
    } catch (error) {
        console.error('Error fetching media:', error);
        res.status(500).json({ error: 'Failed to fetch media' });
    }
});

// Get media by display area
app.get('/api/media/display/:area', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }
        
        const displayArea = parseInt(req.params.area);
        const [rows] = await db.execute(
            'SELECT id, filename, original_name, file_size, mime_type, display_area, content_type, url, title, description, sort_order, created_at FROM media WHERE display_area = ? ORDER BY sort_order, created_at DESC',
            [displayArea]
        );
        res.json(rows);
    } catch (error) {
        console.error('Error fetching media by display area:', error);
        res.status(500).json({ error: 'Failed to fetch media' });
    }
});

// Upload media files
app.post('/api/upload', upload.single('media'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        const displayArea = parseInt(req.body.display_area) || 1;

        // Get the next sort order for this display area
        const [maxOrder] = await db.execute(
            'SELECT COALESCE(MAX(sort_order), 0) + 1 as next_order FROM media WHERE display_area = ?',
            [displayArea]
        );
        const nextOrder = maxOrder[0].next_order;

        // Save file info to database
        const [result] = await db.execute(`
            INSERT INTO media (filename, original_name, file_path, file_size, mime_type, display_area, content_type, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, 'file', ?)
        `, [
            req.file.filename,
            req.file.originalname,
            req.file.path,
            req.file.size,
            req.file.mimetype,
            displayArea,
            nextOrder
        ]);

        const mediaInfo = {
            id: result.insertId,
            filename: req.file.filename,
            original_name: req.file.originalname,
            file_size: req.file.size,
            mime_type: req.file.mimetype,
            display_area: displayArea,
            content_type: 'file',
            sort_order: nextOrder
        };

        // Emit real-time update
        io.emit('mediaUpdate');

        console.log('File uploaded successfully:', req.file.filename, 'to display area:', displayArea);
        res.json({
            success: true,
            message: 'File uploaded successfully',
            media: mediaInfo
        });

    } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ error: 'Failed to upload file: ' + error.message });
    }
});

// Add link (YouTube or website)
app.post('/api/add-link', async (req, res) => {
    try {
        const { url, title, display_area = 1 } = req.body;

        if (!url) {
            return res.status(400).json({ error: 'URL is required' });
        }

        if (!validateUrl(url)) {
            return res.status(400).json({ error: 'Invalid URL format' });
        }

        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        const contentType = detectContentType(url);
        let processedUrl = url;
        let linkTitle = title || 'Untitled Link';
        let description = '';

        // Process YouTube URLs
        if (contentType === 'youtube') {
            const youtubeData = processYouTubeUrl(url);
            if (!youtubeData) {
                return res.status(400).json({ error: 'Invalid YouTube URL' });
            }
            processedUrl = youtubeData.embedUrl;
            if (!title) {
                linkTitle = 'YouTube Video';
            }
            description = `YouTube Video ID: ${youtubeData.videoId}`;
        }

        const displayAreaNum = parseInt(display_area);
        if (displayAreaNum < 1 || displayAreaNum > 3) {
            return res.status(400).json({ error: 'Display area must be 1, 2, or 3' });
        }

        // Get the next sort order
        const [maxOrder] = await db.execute(
            'SELECT COALESCE(MAX(sort_order), 0) + 1 as next_order FROM media WHERE display_area = ?',
            [displayAreaNum]
        );
        const nextOrder = maxOrder[0].next_order;

        // Save link to database
        const [result] = await db.execute(`
            INSERT INTO media (content_type, url, title, description, display_area, sort_order)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [
            contentType,
            processedUrl,
            linkTitle,
            description,
            displayAreaNum,
            nextOrder
        ]);

        const linkInfo = {
            id: result.insertId,
            content_type: contentType,
            url: processedUrl,
            title: linkTitle,
            description: description,
            display_area: displayAreaNum,
            sort_order: nextOrder
        };

        // Emit real-time update
        io.emit('mediaUpdate');

        console.log('Link added successfully:', linkTitle, 'to display area:', displayAreaNum);
        res.json({
            success: true,
            message: 'Link added successfully',
            link: linkInfo
        });

    } catch (error) {
        console.error('Add link error:', error);
        res.status(500).json({ error: 'Failed to add link: ' + error.message });
    }
});

// Reorder media content
app.post('/api/media/reorder', async (req, res) => {
    try {
        const { items } = req.body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Items array is required' });
        }

        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        // Update sort orders for each item
        for (const item of items) {
            if (item.id && typeof item.sort_order === 'number') {
                await db.execute(
                    'UPDATE media SET sort_order = ? WHERE id = ?',
                    [item.sort_order, item.id]
                );
            }
        }

        // Emit real-time update
        io.emit('mediaUpdate');

        console.log('Media reordered successfully');
        res.json({ success: true, message: 'Content reordered successfully' });

    } catch (error) {
        console.error('Reorder error:', error);
        res.status(500).json({ error: 'Failed to reorder content' });
    }
});

// Get storage usage information
app.get('/api/storage', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        // Get storage statistics
        const [totalSize] = await db.execute(`
            SELECT 
                SUM(CASE WHEN content_type = 'file' THEN file_size ELSE 0 END) as total_bytes,
                COUNT(*) as total_items,
                SUM(CASE WHEN content_type = 'file' THEN 1 ELSE 0 END) as file_items,
                SUM(CASE WHEN content_type = 'youtube' THEN 1 ELSE 0 END) as youtube_items,
                SUM(CASE WHEN content_type = 'website' THEN 1 ELSE 0 END) as website_items
            FROM media
        `);

        const [areaBreakdown] = await db.execute(`
            SELECT 
                display_area,
                SUM(CASE WHEN content_type = 'file' THEN file_size ELSE 0 END) as area_bytes,
                COUNT(*) as area_items
            FROM media 
            GROUP BY display_area
        `);

        const totalBytes = totalSize[0].total_bytes || 0;
        const totalGB = totalBytes / (1024 * 1024 * 1024);
        const limitGB = 50; // 50GB storage limit

        const storageInfo = {
            used_bytes: totalBytes,
            used_gb: parseFloat(totalGB.toFixed(2)),
            limit_gb: limitGB,
            usage_percentage: parseFloat(((totalGB / limitGB) * 100).toFixed(1)),
            remaining_gb: parseFloat((limitGB - totalGB).toFixed(2)),
            total_items: totalSize[0].total_items,
            breakdown: {
                files: totalSize[0].file_items || 0,
                youtube: totalSize[0].youtube_items || 0,
                websites: totalSize[0].website_items || 0
            },
            areas: areaBreakdown.reduce((acc, area) => {
                acc[`area_${area.display_area}`] = {
                    bytes: area.area_bytes || 0,
                    gb: parseFloat(((area.area_bytes || 0) / (1024 * 1024 * 1024)).toFixed(2)),
                    items: area.area_items
                };
                return acc;
            }, {})
        };

        res.json(storageInfo);

    } catch (error) {
        console.error('Storage info error:', error);
        res.status(500).json({ error: 'Failed to fetch storage information' });
    }
});

// Delete media
app.delete('/api/media/:id', async (req, res) => {
    try {
        const mediaId = req.params.id;

        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        // Get file info before deletion
        const [rows] = await db.execute('SELECT * FROM media WHERE id = ?', [mediaId]);
        
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Media not found' });
        }

        const media = rows[0];

        // Delete file from filesystem (only for file type)
        if (media.content_type === 'file' && media.filename) {
            const filePath = path.join(__dirname, 'uploads', media.filename);
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        }

        // Delete from database
        await db.execute('DELETE FROM media WHERE id = ?', [mediaId]);

        // Emit real-time update
        io.emit('mediaUpdate');

        console.log('Content deleted successfully:', media.title || media.filename || `ID ${mediaId}`);
        res.json({ success: true, message: 'Content deleted successfully' });

    } catch (error) {
        console.error('Delete error:', error);
        res.status(500).json({ error: 'Failed to delete content' });
    }
});

// Get specific media info
app.get('/api/media/:id', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }
        
        const [rows] = await db.execute('SELECT * FROM media WHERE id = ?', [req.params.id]);
        
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Media not found' });
        }

        res.json(rows[0]);
    } catch (error) {
        console.error('Error fetching media:', error);
        res.status(500).json({ error: 'Failed to fetch media' });
    }
});

// Test database connection
app.get('/api/test-db', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }
        
        const [rows] = await db.execute('SELECT 1 as test');
        const [mediaCount] = await db.execute('SELECT COUNT(*) as count FROM media');
        
        res.json({ 
            success: true, 
            message: 'Database connection working!',
            database: dbConfig.database,
            media_count: mediaCount[0].count
        });
    } catch (error) {
        console.error('Database test error:', error);
        res.status(500).json({ error: 'Database connection failed' });
    }
});

// Get server statistics
app.get('/api/stats', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        const [totalMedia] = await db.execute('SELECT COUNT(*) as count FROM media');
        const [displayArea1] = await db.execute('SELECT COUNT(*) as count FROM media WHERE display_area = 1');
        const [displayArea2] = await db.execute('SELECT COUNT(*) as count FROM media WHERE display_area = 2');
        const [displayArea3] = await db.execute('SELECT COUNT(*) as count FROM media WHERE display_area = 3');
        const [totalSize] = await db.execute('SELECT SUM(file_size) as size FROM media WHERE content_type = "file"');
        const [contentTypes] = await db.execute('SELECT content_type, COUNT(*) as count FROM media GROUP BY content_type');

        res.json({
            total_media: totalMedia[0].count,
            display_areas: {
                main: displayArea1[0].count,
                top_right: displayArea2[0].count,
                bottom_right: displayArea3[0].count
            },
            content_types: contentTypes.reduce((acc, type) => {
                acc[type.content_type] = type.count;
                return acc;
            }, {}),
            total_file_size_mb: Math.round((totalSize[0].size || 0) / (1024 * 1024))
        });
    } catch (error) {
        console.error('Stats error:', error);
        res.status(500).json({ error: 'Failed to fetch stats' });
    }
});

// Get storage usage information
app.get('/api/storage', async (req, res) => {
    try {
        if (!db) {
            return res.status(500).json({ error: 'Database not connected' });
        }

        // Get storage statistics
        const [totalSize] = await db.execute(`
            SELECT 
                SUM(CASE WHEN content_type = 'file' THEN file_size ELSE 0 END) as total_bytes,
                COUNT(*) as total_items,
                SUM(CASE WHEN content_type = 'file' THEN 1 ELSE 0 END) as file_items,
                SUM(CASE WHEN content_type = 'youtube' THEN 1 ELSE 0 END) as youtube_items,
                SUM(CASE WHEN content_type = 'website' THEN 1 ELSE 0 END) as website_items
            FROM media
        `);

        const [areaBreakdown] = await db.execute(`
            SELECT 
                display_area,
                SUM(CASE WHEN content_type = 'file' THEN file_size ELSE 0 END) as area_bytes,
                COUNT(*) as area_items
            FROM media 
            GROUP BY display_area
        `);

        const totalBytes = totalSize[0].total_bytes || 0;
        const totalGB = totalBytes / (1024 * 1024 * 1024);
        const limitGB = 50; // 50GB storage limit

        const storageInfo = {
            used_bytes: totalBytes,
            used_gb: parseFloat(totalGB.toFixed(2)),
            limit_gb: limitGB,
            usage_percentage: parseFloat(((totalGB / limitGB) * 100).toFixed(1)),
            remaining_gb: parseFloat((limitGB - totalGB).toFixed(2)),
            total_items: totalSize[0].total_items,
            breakdown: {
                files: totalSize[0].file_items || 0,
                youtube: totalSize[0].youtube_items || 0,
                websites: totalSize[0].website_items || 0
            },
            areas: areaBreakdown.reduce((acc, area) => {
                acc[`area_${area.display_area}`] = {
                    bytes: area.area_bytes || 0,
                    gb: parseFloat(((area.area_bytes || 0) / (1024 * 1024 * 1024)).toFixed(2)),
                    items: area.area_items
                };
                return acc;
            }, {})
        };

        res.json(storageInfo);

    } catch (error) {
        console.error('Storage info error:', error);
        res.status(500).json({ error: 'Failed to fetch storage information' });
    }
});
// Serve the main HTML file
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'File too large. Maximum size is 1GB.' });
        }
        return res.status(400).json({ error: 'File upload error: ' + error.message });
    }
    
    console.error('Unhandled error:', error);
    res.status(500).json({ error: 'Internal server error' });
});

// Graceful shutdown
process.on('SIGINT', async () => {
    console.log('\nShutting down gracefully...');
    if (db) {
        await db.end();
        console.log('Database connection closed.');
    }
    server.close(() => {
        console.log('Server closed.');
        process.exit(0);
    });
});

// Start server
async function startServer() {
    await initializeDatabase();
    
    server.listen(PORT, () => {
        console.log('='.repeat(50));
        console.log('🚀 DIGITAL SIGNAGE SERVER STARTED');
        console.log('='.repeat(50));
        console.log(`📍 Server running on: http://localhost:${PORT}`);
        console.log(`🗄️  Database: ${dbConfig.database}`);
        console.log(`🧪 Test database: http://localhost:${PORT}/api/test-db`);
        console.log(`📊 Storage info: http://localhost:${PORT}/api/storage`);
        console.log(`📈 Statistics: http://localhost:${PORT}/api/stats`);
        console.log('='.repeat(50));
    });
}

startServer().catch((error) => {
    console.error('Failed to start server:', error);
    process.exit(1);
});