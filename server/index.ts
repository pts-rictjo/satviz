import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';

const app = express();
const port = Number(process.env.PORT ?? 4174);
// Loopback-only by default: this API has no authentication. Opt in to LAN exposure explicitly.
const host = process.env.HOST ?? '127.0.0.1';
const dataDir = path.resolve(process.env.SATELLITIC_DATA_DIR ?? './simulations');
fs.mkdirSync(dataDir, { recursive: true });
app.use(express.json());

const uploadDir = path.join(dataDir, '.uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({ dest: uploadDir, limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
const MAX_TOTAL_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024 + 32 * 1024 * 1024; // 2 GiB + headroom for sidecars

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'satellitic-visualizer', dataDir }));
app.get('/api/simulations', (_req, res) => {
  const files = fs.readdirSync(dataDir).filter((file) => file.endsWith('.trj'));
  res.json(files.map((name) => ({
    name,
    meta: name.replace(/\.trj$/, '.meta.json'),
    ledger: name.replace(/\.trj$/, '.ledger.json'),
  })));
});
app.get('/api/files/:name', (req, res) => {
  const name = path.basename(req.params.name);
  if (name !== req.params.name) return res.status(400).json({ error: 'Invalid filename' });
  const fullPath = path.join(dataDir, name);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) return res.status(404).json({ error: 'File not found' });
  // Express's sendFile honours Range/If-Range and returns 206 for valid range requests,
  // but explicitly advertise it so clients and proxies know byte ranges are supported.
  res.setHeader('Accept-Ranges', 'bytes');
  res.sendFile(fullPath);
});
app.post('/api/upload', upload.fields([
  { name: 'trajectory', maxCount: 1 },
  { name: 'metadata', maxCount: 1 },
  { name: 'ledger', maxCount: 1 },
]), (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const totalBytes = Object.values(files ?? {}).flat().reduce((sum, file) => sum + (file.size ?? 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    for (const file of Object.values(files ?? {}).flat()) fs.rmSync(file.path, { force: true });
    return res.status(413).json({ error: 'Upload exceeds the total size limit.' });
  }
  if (!files?.trajectory?.[0] || !files.metadata?.[0] || !files.ledger?.[0]) {
    for (const file of Object.values(files ?? {}).flat()) fs.rmSync(file.path, { force: true });
    return res.status(400).json({ error: 'Alla tre filer krävs.' });
  }
  const base = path.basename(files.trajectory[0].originalname).replace(/\.trj$/i, '');
  if (!base || base === '.' || base === '..') {
    for (const file of Object.values(files).flat()) fs.rmSync(file.path, { force: true });
    return res.status(400).json({ error: 'Invalid trajectory filename.' });
  }
  const expectedMeta = `${base}.meta.json`;
  const expectedLedger = `${base}.ledger.json`;
  if (path.basename(files.metadata[0].originalname) !== expectedMeta || path.basename(files.ledger[0].originalname) !== expectedLedger) {
    for (const file of Object.values(files).flat()) fs.rmSync(file.path, { force: true });
    return res.status(400).json({ error: `Sidecar filenames must match ${expectedMeta} and ${expectedLedger}.` });
  }
  const pairs = [
    ['trajectory', `${base}.trj`],
    ['metadata', `${base}.meta.json`],
    ['ledger', `${base}.ledger.json`],
  ] as const;
  const destinations = pairs.map(([, name]) => path.join(dataDir, name));
  if (destinations.some((destination) => fs.existsSync(destination))) {
    for (const file of Object.values(files).flat()) fs.rmSync(file.path, { force: true });
    return res.status(409).json({ error: 'A simulation with this name already exists; refusing to overwrite it.' });
  }
  try {
    for (const [key, name] of pairs) fs.renameSync(files[key][0].path, path.join(dataDir, name));
    return res.json({ ok: true, name: base });
  } catch (error) {
    for (const destination of destinations) {
      if (fs.existsSync(destination)) fs.rmSync(destination, { force: true });
    }
    return res.status(500).json({ error: error instanceof Error ? error.message : 'Upload failed.' });
  }
});

app.listen(port, host, () => console.log(`Satellitic Visualizer API listening on http://${host}:${port}`));
