import {
	DDSPixelFormat,
	DDSHeaderDXT10,
	DDPF_FOURCC,
	FOURCC_DXT1,
	FOURCC_DXT2,
	FOURCC_DXT3,
	FOURCC_DXT4,
	FOURCC_DXT5,
	DDPF_RGB,
	DDPF_ALPHA_CHANNEL,
	DDPF_LUMINANCE,
	DDPF_ALPHA,
	DDPF_YUV,
	DxgiFormat,
} from "./typedef";
import { UserError } from "../../common";

export enum PixelValueType {
	typeless = 0,
	float = 0x10,
	uint = 0x20,
	unorm = 0x22,
	sint = 0x21,
	snorm = 0x23,
}

export enum CompressFormat {
	bc1 = 1,
	bc2,
	bc3,
	bc4,
	bc5,
	bc6h,
	bc7,
}

export enum ChannelFormat {
	rgb = 0,
	rgba = 1,
	yuv = 2,
	yuva = 3,
	l = 4,
	la = 5,
	a = 7,
	rg = 8,
	r = 10,
	d = 14,
}

interface PixelFormatBase {
	compressed: boolean;
	valueType: PixelValueType;
}

export interface CompressedPixelFormat extends PixelFormatBase {
	compressed: true;
	compressFormat: CompressFormat;
	alphaPremultiplied: boolean;
}

export interface RawPixelFormat extends PixelFormatBase {
	compressed: false;
	bitsPerPixel: number;
	channelCount: number;
	channelOrderInPixel: number[];
	channelStartInPixel: number[];
	channelLengthInPixel: number[];
	channelFormat: ChannelFormat;
}

export type PixelFormat = CompressedPixelFormat | RawPixelFormat;

export function convertPixelFormat(
	ddsPixelFormat: DDSPixelFormat,
	dxt10Header?: DDSHeaderDXT10,
): PixelFormat {
	if (dxt10Header) {
		return convertDx10PixelFormat(dxt10Header);
	}
	if (ddsPixelFormat.dwFlags & DDPF_FOURCC) {
		return convertFourCCPixelFormat(ddsPixelFormat.dwFourCC);
	}

	return convertNormalPixelFormat(ddsPixelFormat);
}

// Width and height are already bounded by assertImageDimensions, so the products stay exact.
export function getImageSizeInBytes(
	pixelFormat: PixelFormat,
	width: number,
	height: number,
): number {
	if (pixelFormat.compressed) {
		const blocksPerRow = Math.max(1, Math.ceil(width / 4));
		const blocksPerColumn = Math.max(1, Math.ceil(height / 4));
		return blocksPerRow * blocksPerColumn * getBlockSize(pixelFormat.compressFormat);
	}

	if (
		!Number.isSafeInteger(pixelFormat.bitsPerPixel) ||
		pixelFormat.bitsPerPixel < 1 ||
		pixelFormat.bitsPerPixel > 128
	) {
		throw new UserError(
			`DDS bits-per-pixel value ${pixelFormat.bitsPerPixel} is not valid`,
		);
	}
	return Math.ceil((pixelFormat.bitsPerPixel * width) / 8) * height;
}

export function getBlockSize(compressFormat: CompressFormat): number {
	return compressFormat === CompressFormat.bc1 ||
		compressFormat === CompressFormat.bc4
		? 8
		: 16;
}

function convertFourCCPixelFormat(fourCC: number): PixelFormat {
	let compressFormat: CompressFormat;
	let alphaPremultiplied: boolean = false;
	switch (fourCC) {
		case FOURCC_DXT1:
			compressFormat = CompressFormat.bc1;
			break;
		case FOURCC_DXT2:
		case FOURCC_DXT3:
			compressFormat = CompressFormat.bc2;
			alphaPremultiplied = fourCC === FOURCC_DXT2;
			break;
		case FOURCC_DXT4:
		case FOURCC_DXT5:
			alphaPremultiplied = fourCC === FOURCC_DXT4;
			compressFormat = CompressFormat.bc3;
			break;
		default:
			throw new UserError("fourCC value not supported: " + fourCC);
	}

	return {
		compressed: true,
		valueType: PixelValueType.uint,
		compressFormat,
		alphaPremultiplied,
	};
}

function convertDx10PixelFormat(dxt10Header: DDSHeaderDXT10): PixelFormat {
	const format = dxgiFormats[dxt10Header.dxgiFormat];
	if (format) {
		return format;
	}

	throw new UserError(
		`Not supported DXGI format ${DxgiFormat[dxt10Header.dxgiFormat]} (${dxt10Header.dxgiFormat})`,
	);
}

function convertNormalPixelFormat(ddsPixelFormat: DDSPixelFormat): PixelFormat {
	const pfflags = ddsPixelFormat.dwFlags;
	let channelFormat: ChannelFormat;
	const channelIdStartLength: [number, number, number][] = [];

	if (pfflags & DDPF_ALPHA_CHANNEL) {
		channelFormat = ChannelFormat.a;
		channelIdStartLength.push(
			getStartLengthByMask(0, ddsPixelFormat.dwABitMask),
		);
	} else if (pfflags & DDPF_LUMINANCE) {
		channelFormat = ChannelFormat.l;
		channelIdStartLength.push(
			getStartLengthByMask(0, ddsPixelFormat.dwRBitMask),
		);

		if (pfflags & DDPF_ALPHA) {
			channelIdStartLength.push(
				getStartLengthByMask(1, ddsPixelFormat.dwABitMask),
			);
			channelFormat = ChannelFormat.la;
		}
	} else if (pfflags & (DDPF_YUV | DDPF_RGB)) {
		const yuv = (pfflags & DDPF_YUV) !== 0;
		channelFormat = yuv ? ChannelFormat.yuv : ChannelFormat.rgb;
		channelIdStartLength.push(
			getStartLengthByMask(0, ddsPixelFormat.dwRBitMask),
		);
		channelIdStartLength.push(
			getStartLengthByMask(1, ddsPixelFormat.dwGBitMask),
		);
		channelIdStartLength.push(
			getStartLengthByMask(2, ddsPixelFormat.dwBBitMask),
		);

		if (pfflags & DDPF_ALPHA) {
			channelIdStartLength.push(
				getStartLengthByMask(3, ddsPixelFormat.dwABitMask),
			);
			channelFormat = yuv ? ChannelFormat.yuva : ChannelFormat.rgba;
		}
	} else {
		throw new UserError("Unknown pixel format flags " + pfflags);
	}

	const bitsPerPixel = ddsPixelFormat.dwRGBBitCount;

	return rawPixelFormat(
		channelFormat,
		PixelValueType.uint,
		bitsPerPixel,
		channelIdStartLength.map((v) => v[1]),
		channelIdStartLength.map((v) => v[2]),
	);
}

function getStartLengthByMask(
	id: number,
	mask: number,
): [number, number, number] {
	const start = tail0count(mask);
	if (all1Count((mask >>> start) + 1) > 1) {
		throw new UserError("Not valid mask: " + mask);
	}
	return [id, start, all1Count(mask)];
}

function tail0count(v: number): number {
	if (v === 0) {
		return 0;
	}

	let r = 0;
	while ((v & 1) === 0) {
		v >>>= 1;
		r++;
	}
	return r;
}

function all1Count(v: number): number {
	v = ((v & 0xaaaaaaaa) >>> 1) + (v & 0x55555555);
	v = ((v & 0xcccccccc) >>> 2) + (v & 0x33333333);
	v = ((v & 0xf0f0f0f0) >>> 4) + (v & 0x0f0f0f0f);
	v = ((v & 0xff00ff00) >>> 8) + (v & 0x00ff00ff);
	v = ((v & 0xffff0000) >>> 16) + (v & 0x0000ffff);
	return v;
}

const formatToChannelCount: Record<ChannelFormat, number> = {
	[ChannelFormat.rgb]: 3,
	[ChannelFormat.rgba]: 4,
	[ChannelFormat.yuv]: 3,
	[ChannelFormat.yuva]: 4,
	[ChannelFormat.l]: 1,
	[ChannelFormat.la]: 2,
	[ChannelFormat.a]: 1,
	[ChannelFormat.rg]: 2,
	[ChannelFormat.r]: 1,
	[ChannelFormat.d]: 1,
};

function rawPixelFormat(
	format: ChannelFormat,
	valueType: PixelValueType,
	bitsPerPixel: number,
	channelStartInPixel: number[],
	channelLengthInPixel: number[],
): RawPixelFormat {
	const channelIdStartLength = channelStartInPixel.map(
		(start, id): [number, number, number] => [id, start, channelLengthInPixel[id]!],
	);
	channelIdStartLength.sort((a, b) => a[1] - b[1]);

	if (
		!channelIdStartLength.every((v, i, a) => {
			const next = a[i + 1];
			return i === a.length - 1
				? v[1] + v[2] <= bitsPerPixel
				: next !== undefined && v[1] + v[2] === next[1];
		})
	) {
		throw new UserError(
			"Masks not compact: " +
				channelIdStartLength.map((v) => (2 ** v[2] - 1) * 2 ** v[1]),
		);
	}

	return {
		compressed: false,
		channelFormat: format,
		channelCount: formatToChannelCount[format],
		bitsPerPixel,
		channelOrderInPixel: channelIdStartLength.map((v) => v[0]),
		channelStartInPixel,
		channelLengthInPixel,
		valueType,
	};
}

function compressedPixelFormat(
	format: CompressFormat,
	valueType: PixelValueType,
): CompressedPixelFormat {
	return {
		compressed: true,
		compressFormat: format,
		valueType,
		alphaPremultiplied: false,
	};
}

function rawLayout(
	format: ChannelFormat,
	bitsPerPixel: number,
	channelStartInPixel: number[],
	channelLengthInPixel: number[],
): (valueType: PixelValueType) => RawPixelFormat {
	return (valueType) =>
		rawPixelFormat(
			format,
			valueType,
			bitsPerPixel,
			channelStartInPixel,
			channelLengthInPixel,
		);
}

const { typeless, float, uint, unorm, sint, snorm } = PixelValueType;

// Named after the channels and their bits; xN is N unused bits. A bgr layout lists where r, g
// and b start, so its offsets run backwards.
const rgba32 = rawLayout(ChannelFormat.rgba, 128, [0, 32, 64, 96], [32, 32, 32, 32]);
const rgb32 = rawLayout(ChannelFormat.rgb, 96, [0, 32, 64], [32, 32, 32]);
const rgba16 = rawLayout(ChannelFormat.rgba, 64, [0, 16, 32, 48], [16, 16, 16, 16]);
const rg32 = rawLayout(ChannelFormat.rg, 64, [0, 32], [32, 32]);
const r32g8x24 = rawLayout(ChannelFormat.rg, 64, [0, 32], [32, 8]);
const r32x32 = rawLayout(ChannelFormat.r, 64, [0], [32]);
const rgba1010102 = rawLayout(ChannelFormat.rgba, 32, [0, 10, 20, 30], [10, 10, 10, 2]);
const rgba8 = rawLayout(ChannelFormat.rgba, 32, [0, 8, 16, 24], [8, 8, 8, 8]);
const rg16 = rawLayout(ChannelFormat.rg, 32, [0, 16], [16, 16]);
const r32 = rawLayout(ChannelFormat.r, 32, [0], [32]);
const d32 = rawLayout(ChannelFormat.d, 32, [0], [32]);
const r24g8 = rawLayout(ChannelFormat.rg, 32, [0, 24], [24, 8]);
const r24x8 = rawLayout(ChannelFormat.r, 32, [0], [24]);
const rg8 = rawLayout(ChannelFormat.rg, 16, [0, 8], [8, 8]);
const r16 = rawLayout(ChannelFormat.r, 16, [0], [16]);
const d16 = rawLayout(ChannelFormat.d, 16, [0], [16]);
const r8 = rawLayout(ChannelFormat.r, 8, [0], [8]);
const a8 = rawLayout(ChannelFormat.a, 8, [0], [8]);
const bgr565 = rawLayout(ChannelFormat.rgb, 16, [11, 5, 0], [5, 6, 5]);
const bgra5551 = rawLayout(ChannelFormat.rgba, 16, [10, 5, 0, 15], [5, 5, 5, 1]);
const bgra8 = rawLayout(ChannelFormat.rgba, 32, [16, 8, 0, 24], [8, 8, 8, 8]);
const bgr8x8 = rawLayout(ChannelFormat.rgb, 32, [16, 8, 0], [8, 8, 8]);
const ayuv8 = rawLayout(ChannelFormat.yuva, 32, [16, 8, 0, 24], [8, 8, 8, 8]);
const bgra4 = rawLayout(ChannelFormat.rgba, 16, [8, 4, 0, 12], [4, 4, 4, 4]);

// Left out on purpose:
// - two value types in one pixel: D32_FLOAT_S8X24, D24_UNORM_S8, R10G10B10_XR_BIAS_A2
// - first channel not at bit 0: X32_G8X24, X24_G8
// - float layouts we cannot read: R11G11B10, R9G9B9E5, BC6H_UF16, BC6H_SF16
// - unknown bit order: R1
// - packed, planar or palette pixels: R8G8_B8G8, NV12, YUY2, P8 and the like
//
// An sRGB format reads as plain unorm: the PNG it is written to is sRGB as well.
const dxgiFormats: Partial<Record<DxgiFormat, PixelFormat>> = {
	[DxgiFormat.DXGI_FORMAT_R32G32B32A32_TYPELESS]: rgba32(typeless),
	[DxgiFormat.DXGI_FORMAT_R32G32B32A32_FLOAT]: rgba32(float),
	[DxgiFormat.DXGI_FORMAT_R32G32B32A32_UINT]: rgba32(uint),
	[DxgiFormat.DXGI_FORMAT_R32G32B32A32_SINT]: rgba32(sint),
	[DxgiFormat.DXGI_FORMAT_R32G32B32_TYPELESS]: rgb32(typeless),
	[DxgiFormat.DXGI_FORMAT_R32G32B32_FLOAT]: rgb32(float),
	[DxgiFormat.DXGI_FORMAT_R32G32B32_UINT]: rgb32(uint),
	[DxgiFormat.DXGI_FORMAT_R32G32B32_SINT]: rgb32(sint),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_TYPELESS]: rgba16(typeless),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_FLOAT]: rgba16(float),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_UNORM]: rgba16(unorm),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_UINT]: rgba16(uint),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_SNORM]: rgba16(snorm),
	[DxgiFormat.DXGI_FORMAT_R16G16B16A16_SINT]: rgba16(sint),
	[DxgiFormat.DXGI_FORMAT_R32G32_TYPELESS]: rg32(typeless),
	[DxgiFormat.DXGI_FORMAT_R32G32_FLOAT]: rg32(float),
	[DxgiFormat.DXGI_FORMAT_R32G32_UINT]: rg32(uint),
	[DxgiFormat.DXGI_FORMAT_R32G32_SINT]: rg32(sint),
	[DxgiFormat.DXGI_FORMAT_R32G8X24_TYPELESS]: r32g8x24(typeless),
	[DxgiFormat.DXGI_FORMAT_R32_FLOAT_X8X24_TYPELESS]: r32x32(float),
	[DxgiFormat.DXGI_FORMAT_R10G10B10A2_TYPELESS]: rgba1010102(typeless),
	[DxgiFormat.DXGI_FORMAT_R10G10B10A2_UNORM]: rgba1010102(unorm),
	[DxgiFormat.DXGI_FORMAT_R10G10B10A2_UINT]: rgba1010102(uint),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_TYPELESS]: rgba8(typeless),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_UNORM]: rgba8(unorm),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_UNORM_SRGB]: rgba8(unorm),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_UINT]: rgba8(uint),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_SNORM]: rgba8(snorm),
	[DxgiFormat.DXGI_FORMAT_R8G8B8A8_SINT]: rgba8(sint),
	[DxgiFormat.DXGI_FORMAT_R16G16_TYPELESS]: rg16(typeless),
	[DxgiFormat.DXGI_FORMAT_R16G16_FLOAT]: rg16(float),
	[DxgiFormat.DXGI_FORMAT_R16G16_UNORM]: rg16(unorm),
	[DxgiFormat.DXGI_FORMAT_R16G16_UINT]: rg16(uint),
	[DxgiFormat.DXGI_FORMAT_R16G16_SNORM]: rg16(snorm),
	[DxgiFormat.DXGI_FORMAT_R16G16_SINT]: rg16(sint),
	[DxgiFormat.DXGI_FORMAT_R32_TYPELESS]: r32(typeless),
	[DxgiFormat.DXGI_FORMAT_D32_FLOAT]: d32(float),
	[DxgiFormat.DXGI_FORMAT_R32_FLOAT]: r32(float),
	[DxgiFormat.DXGI_FORMAT_R32_UINT]: r32(uint),
	[DxgiFormat.DXGI_FORMAT_R32_SINT]: r32(sint),
	[DxgiFormat.DXGI_FORMAT_R24G8_TYPELESS]: r24g8(typeless),
	[DxgiFormat.DXGI_FORMAT_R24_UNORM_X8_TYPELESS]: r24x8(unorm),
	[DxgiFormat.DXGI_FORMAT_R8G8_TYPELESS]: rg8(typeless),
	[DxgiFormat.DXGI_FORMAT_R8G8_UNORM]: rg8(unorm),
	[DxgiFormat.DXGI_FORMAT_R8G8_UINT]: rg8(uint),
	[DxgiFormat.DXGI_FORMAT_R8G8_SNORM]: rg8(snorm),
	[DxgiFormat.DXGI_FORMAT_R8G8_SINT]: rg8(sint),
	[DxgiFormat.DXGI_FORMAT_R16_TYPELESS]: r16(typeless),
	[DxgiFormat.DXGI_FORMAT_R16_FLOAT]: r16(float),
	[DxgiFormat.DXGI_FORMAT_D16_UNORM]: d16(unorm),
	[DxgiFormat.DXGI_FORMAT_R16_UNORM]: r16(unorm),
	[DxgiFormat.DXGI_FORMAT_R16_UINT]: r16(uint),
	[DxgiFormat.DXGI_FORMAT_R16_SNORM]: r16(snorm),
	[DxgiFormat.DXGI_FORMAT_R16_SINT]: r16(sint),
	[DxgiFormat.DXGI_FORMAT_R8_TYPELESS]: r8(typeless),
	[DxgiFormat.DXGI_FORMAT_R8_UNORM]: r8(unorm),
	[DxgiFormat.DXGI_FORMAT_R8_UINT]: r8(uint),
	[DxgiFormat.DXGI_FORMAT_R8_SNORM]: r8(snorm),
	[DxgiFormat.DXGI_FORMAT_R8_SINT]: r8(sint),
	[DxgiFormat.DXGI_FORMAT_A8_UNORM]: a8(unorm),
	[DxgiFormat.DXGI_FORMAT_BC1_TYPELESS]: compressedPixelFormat(CompressFormat.bc1, typeless),
	[DxgiFormat.DXGI_FORMAT_BC1_UNORM]: compressedPixelFormat(CompressFormat.bc1, unorm),
	[DxgiFormat.DXGI_FORMAT_BC1_UNORM_SRGB]: compressedPixelFormat(CompressFormat.bc1, unorm),
	[DxgiFormat.DXGI_FORMAT_BC2_TYPELESS]: compressedPixelFormat(CompressFormat.bc2, typeless),
	[DxgiFormat.DXGI_FORMAT_BC2_UNORM]: compressedPixelFormat(CompressFormat.bc2, unorm),
	[DxgiFormat.DXGI_FORMAT_BC2_UNORM_SRGB]: compressedPixelFormat(CompressFormat.bc2, unorm),
	[DxgiFormat.DXGI_FORMAT_BC3_TYPELESS]: compressedPixelFormat(CompressFormat.bc3, typeless),
	[DxgiFormat.DXGI_FORMAT_BC3_UNORM]: compressedPixelFormat(CompressFormat.bc3, unorm),
	[DxgiFormat.DXGI_FORMAT_BC3_UNORM_SRGB]: compressedPixelFormat(CompressFormat.bc3, unorm),
	[DxgiFormat.DXGI_FORMAT_BC4_TYPELESS]: compressedPixelFormat(CompressFormat.bc4, typeless),
	[DxgiFormat.DXGI_FORMAT_BC4_UNORM]: compressedPixelFormat(CompressFormat.bc4, unorm),
	[DxgiFormat.DXGI_FORMAT_BC4_SNORM]: compressedPixelFormat(CompressFormat.bc4, snorm),
	[DxgiFormat.DXGI_FORMAT_BC5_TYPELESS]: compressedPixelFormat(CompressFormat.bc5, typeless),
	[DxgiFormat.DXGI_FORMAT_BC5_UNORM]: compressedPixelFormat(CompressFormat.bc5, unorm),
	[DxgiFormat.DXGI_FORMAT_BC5_SNORM]: compressedPixelFormat(CompressFormat.bc5, snorm),
	[DxgiFormat.DXGI_FORMAT_B5G6R5_UNORM]: bgr565(unorm),
	[DxgiFormat.DXGI_FORMAT_B5G5R5A1_UNORM]: bgra5551(unorm),
	[DxgiFormat.DXGI_FORMAT_B8G8R8A8_UNORM]: bgra8(unorm),
	[DxgiFormat.DXGI_FORMAT_B8G8R8X8_UNORM]: bgr8x8(unorm),
	[DxgiFormat.DXGI_FORMAT_B8G8R8A8_TYPELESS]: bgra8(typeless),
	[DxgiFormat.DXGI_FORMAT_B8G8R8A8_UNORM_SRGB]: bgra8(unorm),
	[DxgiFormat.DXGI_FORMAT_B8G8R8X8_TYPELESS]: bgr8x8(typeless),
	[DxgiFormat.DXGI_FORMAT_B8G8R8X8_UNORM_SRGB]: bgr8x8(unorm),
	[DxgiFormat.DXGI_FORMAT_BC6H_TYPELESS]: compressedPixelFormat(CompressFormat.bc6h, typeless),
	[DxgiFormat.DXGI_FORMAT_BC7_TYPELESS]: compressedPixelFormat(CompressFormat.bc7, typeless),
	[DxgiFormat.DXGI_FORMAT_BC7_UNORM]: compressedPixelFormat(CompressFormat.bc7, unorm),
	[DxgiFormat.DXGI_FORMAT_BC7_UNORM_SRGB]: compressedPixelFormat(CompressFormat.bc7, unorm),
	[DxgiFormat.DXGI_FORMAT_AYUV]: ayuv8(typeless),
	[DxgiFormat.DXGI_FORMAT_B4G4R4A4_UNORM]: bgra4(unorm),
};
