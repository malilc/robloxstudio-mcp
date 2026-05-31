const CaptureService = game.GetService("CaptureService");
const AssetService = game.GetService("AssetService");

const MAX_TILE_SIZE = 1024;
const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const PAD_BYTE = string.byte("=")[0];

const B64: number[] = [];
for (let i = 0; i < 64; i++) {
	B64[i] = string.byte(BASE64_CHARS, i + 1)[0];
}

type CaptureOptions = {
	maxWidth?: unknown;
	maxHeight?: unknown;
};

function encodeBase64(buf: buffer): string {
	const len = buffer.len(buf);
	const fullTriples = math.floor(len / 3);
	const remaining = len - fullTriples * 3;
	const outLen = (fullTriples + (remaining > 0 ? 1 : 0)) * 4;
	const out = buffer.create(outLen);

	let si = 0;
	let di = 0;

	for (let t = 0; t < fullTriples; t++) {
		const b0 = buffer.readu8(buf, si);
		const b1 = buffer.readu8(buf, si + 1);
		const b2 = buffer.readu8(buf, si + 2);

		buffer.writeu8(out, di, B64[bit32.rshift(b0, 2)]);
		buffer.writeu8(out, di + 1, B64[bit32.bor(bit32.lshift(bit32.band(b0, 3), 4), bit32.rshift(b1, 4))]);
		buffer.writeu8(out, di + 2, B64[bit32.bor(bit32.lshift(bit32.band(b1, 15), 2), bit32.rshift(b2, 6))]);
		buffer.writeu8(out, di + 3, B64[bit32.band(b2, 63)]);

		si += 3;
		di += 4;
	}

	if (remaining === 2) {
		const b0 = buffer.readu8(buf, si);
		const b1 = buffer.readu8(buf, si + 1);
		buffer.writeu8(out, di, B64[bit32.rshift(b0, 2)]);
		buffer.writeu8(out, di + 1, B64[bit32.bor(bit32.lshift(bit32.band(b0, 3), 4), bit32.rshift(b1, 4))]);
		buffer.writeu8(out, di + 2, B64[bit32.lshift(bit32.band(b1, 15), 2)]);
		buffer.writeu8(out, di + 3, PAD_BYTE);
	} else if (remaining === 1) {
		const b0 = buffer.readu8(buf, si);
		buffer.writeu8(out, di, B64[bit32.rshift(b0, 2)]);
		buffer.writeu8(out, di + 1, B64[bit32.lshift(bit32.band(b0, 3), 4)]);
		buffer.writeu8(out, di + 2, PAD_BYTE);
		buffer.writeu8(out, di + 3, PAD_BYTE);
	}

	return buffer.tostring(out);
}

function readPixelsTiled(img: EditableImage, w: number, h: number): buffer {
	const BYTES_PER_PIXEL = 4;
	const fullBuf = buffer.create(w * h * BYTES_PER_PIXEL);
	const fullRowBytes = w * BYTES_PER_PIXEL;

	for (let ty = 0; ty < h; ty += MAX_TILE_SIZE) {
		const tileH = math.min(MAX_TILE_SIZE, h - ty);
		for (let tx = 0; tx < w; tx += MAX_TILE_SIZE) {
			const tileW = math.min(MAX_TILE_SIZE, w - tx);
			const tileBuf = img.ReadPixelsBuffer(new Vector2(tx, ty), new Vector2(tileW, tileH));
			const tileRowBytes = tileW * BYTES_PER_PIXEL;
			for (let row = 0; row < tileH; row++) {
				buffer.copy(fullBuf, (ty + row) * fullRowBytes + tx * BYTES_PER_PIXEL, tileBuf, row * tileRowBytes, tileRowBytes);
			}
		}
	}
	return fullBuf;
}

function readPositiveInteger(value: unknown, fallback: number, max: number): number {
	if (typeIs(value, "number") && value > 0) {
		return math.floor(math.min(value, max));
	}
	return fallback;
}

function getScaledSize(w: number, h: number, options?: CaptureOptions): LuaTuple<[number, number]> {
	if (options === undefined) {
		return [w, h] as unknown as LuaTuple<[number, number]>;
	}

	const maxWidth = readPositiveInteger(options.maxWidth, w, 1024);
	const maxHeight = readPositiveInteger(options.maxHeight, h, 1024);
	const scale = math.min(1, maxWidth / w, maxHeight / h);
	const outW = math.max(1, math.floor(w * scale));
	const outH = math.max(1, math.floor(h * scale));

	return [outW, outH] as unknown as LuaTuple<[number, number]>;
}

function resizeRgbaNearest(src: buffer, srcW: number, srcH: number, dstW: number, dstH: number): buffer {
	if (srcW === dstW && srcH === dstH) {
		return src;
	}

	const BYTES_PER_PIXEL = 4;
	const dst = buffer.create(dstW * dstH * BYTES_PER_PIXEL);

	for (let y = 0; y < dstH; y++) {
		const srcY = math.min(srcH - 1, math.floor((y * srcH) / dstH));
		for (let x = 0; x < dstW; x++) {
			const srcX = math.min(srcW - 1, math.floor((x * srcW) / dstW));
			const srcIndex = (srcY * srcW + srcX) * BYTES_PER_PIXEL;
			const dstIndex = (y * dstW + x) * BYTES_PER_PIXEL;

			buffer.writeu8(dst, dstIndex, buffer.readu8(src, srcIndex));
			buffer.writeu8(dst, dstIndex + 1, buffer.readu8(src, srcIndex + 1));
			buffer.writeu8(dst, dstIndex + 2, buffer.readu8(src, srcIndex + 2));
			buffer.writeu8(dst, dstIndex + 3, buffer.readu8(src, srcIndex + 3));
		}
	}

	return dst;
}

function captureScreenshotData(options?: CaptureOptions): unknown {
	let contentId: string | undefined;

	CaptureService.CaptureScreenshot((id: string) => {
		contentId = id;
	});

	const startTime = tick();
	while (contentId === undefined) {
		if (tick() - startTime > 10) {
			return {
				error: "Screenshot capture timed out. Ensure the Studio viewport is visible and you are in Edit mode (not Play mode). Known Roblox bug: capture may fail if viewport renders a solid color.",
			};
		}
		task.wait(0.1);
	}

	const [editableOk, editableResult] = pcall(() => {
		return AssetService.CreateEditableImageAsync(Content.fromUri(contentId!));
	});

	if (!editableOk) {
		return {
			error: `Failed to create EditableImage from screenshot. Enable EditableImage API: Game Settings > Security > 'Allow Mesh / Image APIs'. (${tostring(editableResult)})`,
		};
	}

	const editableImage = editableResult as EditableImage;
	const imgSize = editableImage.Size;
	const w = math.floor(imgSize.X);
	const h = math.floor(imgSize.Y);

	const [readOk, pixelBuffer] = pcall(() => {
		return readPixelsTiled(editableImage, w, h);
	});

	editableImage.Destroy();

	if (!readOk) {
		return { error: `Failed to read pixel data: ${tostring(pixelBuffer)}` };
	}

	const [outW, outH] = getScaledSize(w, h, options);
	const outputBuffer = resizeRgbaNearest(pixelBuffer as buffer, w, h, outW, outH);
	const base64Data = encodeBase64(outputBuffer);

	return {
		success: true,
		width: outW,
		height: outH,
		originalWidth: w,
		originalHeight: h,
		downscaled: outW !== w || outH !== h,
		data: base64Data,
	};
}

function captureScreenshot(requestData?: Record<string, unknown>): unknown {
	return captureScreenshotData(requestData);
}

export = {
	captureScreenshotData,
	captureScreenshot,
};
