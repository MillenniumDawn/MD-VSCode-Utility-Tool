// Runs inside a Node worker_threads worker (see imagedecoder.ts). Decodes DDS/TGA image buffers to
// PNG off the extension-host main thread, and reads the sprite list out of large .gfx files. It reuses the same converter functions as the synchronous
// path, so the decode logic is not duplicated. MUST NOT import 'vscode': the converter/dds graph is
// vscode-free and this file has to stay that way (the worker runs in plain Node, not the host).
import { parentPort } from 'worker_threads';
import { PNG } from 'pngjs';
import { DDS } from './dds';
import { cutFrame, ddsToPng, encodePng, isPngBuffer, pngToPng, tgaToPng } from './converter';
import { parseHoi4File } from '../../hoiformat/hoiparser';
import { getSpriteTypes } from '../../hoiformat/spritetype';

interface DecodeRequest {
    id: number;
    kind: 'dds' | 'tga' | 'gfx';
    // A standalone ArrayBuffer (byteOffset 0) copied by the decoder before transfer.
    buffer: ArrayBuffer;
    // Set to cut a decoded strip into this many frames instead of returning it whole.
    frames?: number;
}

function decode(request: DecodeRequest): void {
    const port = parentPort;
    if (!port) {
        return;
    }

    try {
        if (request.kind === 'gfx') {
            const node = parseHoi4File(Buffer.from(request.buffer).toString('utf-8'), '', { closeBlocksAtEof: true });
            port.postMessage({ id: request.id, sprites: getSpriteTypes(node) });
            return;
        }

        let png: PNG;
        if (request.kind === 'dds') {
            const buffer = Buffer.from(request.buffer);
            png = isPngBuffer(buffer)
                ? pngToPng(buffer)
                : ddsToPng(DDS.parse(request.buffer, 0));
        } else {
            png = tgaToPng(Buffer.from(request.buffer));
        }

        if (request.frames !== undefined) {
            const frameWidth = Math.floor(png.width / request.frames);
            const frames: ArrayBuffer[] = [];
            for (let i = 0; i < request.frames; i++) {
                const frame = cutFrame(png, i, frameWidth);
                frames.push(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);
            }
            port.postMessage({ id: request.id, frames, width: frameWidth, height: png.height }, frames);
            return;
        }

        const pngBuffer = encodePng(png);
        // Copy into a private, exactly sized ArrayBuffer so transferring it back can never detach a
        // pooled Buffer still in use by this worker. The copy happens off the host's main thread.
        const out = pngBuffer.buffer.slice(pngBuffer.byteOffset, pngBuffer.byteOffset + pngBuffer.byteLength) as ArrayBuffer;
        port.postMessage({ id: request.id, png: out, width: png.width, height: png.height }, [out]);
    } catch (e) {
        const info = e instanceof Error ? { message: e.message, name: e.name } : { message: String(e), name: 'Error' };
        port.postMessage({ id: request.id, error: info });
    }
}

// Guarded so importing this module on a non-worker thread (e.g. to force tsc to compile it for a
// test) is a harmless no-op; the handler only attaches when actually spawned as a worker.
if (parentPort) {
    parentPort.on('message', decode);
}
