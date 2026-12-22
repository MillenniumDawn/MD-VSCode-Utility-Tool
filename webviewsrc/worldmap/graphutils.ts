import { Point, Zone } from "./definitions";

export function inBBox(point: Point, bbox: Zone): boolean {
    return point.x >= bbox.x && point.x < bbox.x + bbox.w && point.y >= bbox.y && point.y < bbox.y + bbox.h;
}

// inBBox over packed x, y, w, h zones, without an object per zone.
export function inPackedZones(point: Point, zones: readonly number[]): boolean {
    for (let i = 0; i < zones.length; i += 4) {
        const x = zones[i]!;
        const y = zones[i + 1]!;
        if (point.x >= x && point.x < x + zones[i + 2]! && point.y >= y && point.y < y + zones[i + 3]!) {
            return true;
        }
    }
    return false;
}

export function bboxCenter(bbox: Zone): Point {
    return {
        x: bbox.x + bbox.w / 2,
        y: bbox.y + bbox.h / 2,
    };
}

export function distanceSqr(a: Point, b: Point): number {
    return (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
}

export function distanceHamming(a: Point, b: Point): number {
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
