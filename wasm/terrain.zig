// Island heightfield generator with droplet hydraulic erosion.
// Build: zig build-exe wasm/terrain.zig -target wasm32-freestanding -fno-entry -rdynamic -O ReleaseFast -femit-bin=public/terrain.wasm
const std = @import("std");

pub const N: usize = 1024; // samples per side
pub const WORLD: f32 = 2048.0; // meters per side
const CELL: f32 = WORLD / @as(f32, N);

var height: [N * N]f32 = undefined;
var flow: [N * N]f32 = undefined; // water traffic from erosion, drives wet/river colouring
var perm: [512]u8 = undefined;
var rng: u32 = 1;

export fn size() u32 {
    return N;
}
export fn heightPtr() [*]f32 {
    return &height;
}
export fn flowPtr() [*]f32 {
    return &flow;
}

fn rand() u32 {
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return rng;
}
fn randf() f32 {
    return @as(f32, @floatFromInt(rand() & 0xffffff)) / 16777216.0;
}

fn fade(t: f32) f32 {
    return t * t * t * (t * (t * 6 - 15) + 10);
}
fn grad(h: u8, x: f32, y: f32) f32 {
    return switch (h & 7) {
        0 => x + y,
        1 => -x + y,
        2 => x - y,
        3 => -x - y,
        4 => x,
        5 => -x,
        6 => y,
        else => -y,
    };
}
fn noise(x: f32, y: f32) f32 {
    const fx = @floor(x);
    const fy = @floor(y);
    const xi: usize = @intCast(@as(i32, @intFromFloat(fx)) & 255);
    const yi: usize = @intCast(@as(i32, @intFromFloat(fy)) & 255);
    const xf = x - fx;
    const yf = y - fy;
    const u = fade(xf);
    const v = fade(yf);
    const aa = perm[perm[xi] + yi];
    const ab = perm[perm[xi] + yi + 1];
    const ba = perm[perm[xi + 1] + yi];
    const bb = perm[perm[xi + 1] + yi + 1];
    const x1 = std.math.lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
    const x2 = std.math.lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);
    return std.math.lerp(x1, x2, v) * 0.7; // ~[-1,1]
}
fn fbm(x: f32, y: f32, oct: u32) f32 {
    var sum: f32 = 0;
    var amp: f32 = 0.5;
    var f: f32 = 1;
    var i: u32 = 0;
    while (i < oct) : (i += 1) {
        sum += noise(x * f + @as(f32, @floatFromInt(i)) * 17.3, y * f) * amp;
        f *= 2.03;
        amp *= 0.5;
    }
    return sum;
}
fn ridged(x: f32, y: f32, oct: u32) f32 {
    var sum: f32 = 0;
    var amp: f32 = 0.5;
    var f: f32 = 1;
    var weight: f32 = 1;
    var i: u32 = 0;
    while (i < oct) : (i += 1) {
        var n = 1 - @abs(noise(x * f, y * f + @as(f32, @floatFromInt(i)) * 9.1));
        n = n * n * weight;
        weight = std.math.clamp(n * 1.6, 0, 1);
        sum += n * amp;
        f *= 2.1;
        amp *= 0.5;
    }
    return sum;
}
fn smoothstep(a: f32, b: f32, x: f32) f32 {
    const t = std.math.clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
}

fn shape(px: f32, pz: f32) f32 {
    // domain warp gives the coastline and ranges an organic, non-grid feel
    const wx = px + fbm(px * 0.0011, pz * 0.0011, 4) * 260;
    const wz = pz + fbm(px * 0.0011 + 31, pz * 0.0011 - 7, 4) * 260;
    const d = @sqrt(wx * wx + wz * wz) / (WORLD * 0.5) + fbm(px * 0.0025, pz * 0.0025, 3) * 0.22;
    const island = smoothstep(0.95, 0.62, d);

    const continent = fbm(wx * 0.0009, wz * 0.0009, 3) * 0.5 + 0.5;
    const mountainMask = smoothstep(0.56, 0.78, fbm(wx * 0.0007 + 50, wz * 0.0007 - 20, 3) * 0.5 + 0.5 + d * 0.12);
    const mountains = std.math.pow(f32, ridged(wx * 0.0022, wz * 0.0022, 5), 1.8) * 240 * mountainMask;
    const hills = fbm(wx * 0.0045, wz * 0.0045, 5) * 16 * (0.3 + continent);
    var h = (4 + continent * 20 + hills + mountains) * island - (1 - island) * 45;

    // central basin plateau where the ruins sit
    const r = @sqrt(px * px + pz * pz);
    const plateau = smoothstep(90, 30, r);
    h = std.math.lerp(h, @max(h, 0) * 0.3 + 16 + hills * 0.1, plateau);
    return h;
}

inline fn at(x: usize, z: usize) usize {
    return z * N + x;
}

fn sampleGrad(x: f32, z: f32, gx: *f32, gz: *f32) f32 {
    const ix: usize = @intFromFloat(x);
    const iz: usize = @intFromFloat(z);
    const u = x - @as(f32, @floatFromInt(ix));
    const v = z - @as(f32, @floatFromInt(iz));
    const h00 = height[at(ix, iz)];
    const h10 = height[at(ix + 1, iz)];
    const h01 = height[at(ix, iz + 1)];
    const h11 = height[at(ix + 1, iz + 1)];
    gx.* = (h10 - h00) * (1 - v) + (h11 - h01) * v;
    gz.* = (h01 - h00) * (1 - u) + (h11 - h10) * u;
    return h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v;
}

fn deposit(x: f32, z: f32, amount: f32) void {
    const ix: usize = @intFromFloat(x);
    const iz: usize = @intFromFloat(z);
    const u = x - @as(f32, @floatFromInt(ix));
    const v = z - @as(f32, @floatFromInt(iz));
    height[at(ix, iz)] += amount * (1 - u) * (1 - v);
    height[at(ix + 1, iz)] += amount * u * (1 - v);
    height[at(ix, iz + 1)] += amount * (1 - u) * v;
    height[at(ix + 1, iz + 1)] += amount * u * v;
}

fn erode(droplets: u32) void {
    const inertia: f32 = 0.06;
    const capacityK: f32 = 5.0;
    const minSlope: f32 = 0.01;
    const depositK: f32 = 0.25;
    const erodeK: f32 = 0.35;
    const evaporate: f32 = 0.015;
    const gravity: f32 = 4.0;
    const lim: f32 = @as(f32, @floatFromInt(N - 3));
    var d: u32 = 0;
    while (d < droplets) : (d += 1) {
        var x = 1 + randf() * lim;
        var z = 1 + randf() * lim;
        var dx: f32 = 0;
        var dz: f32 = 0;
        var speed: f32 = 1;
        var water: f32 = 1;
        var sediment: f32 = 0;
        var step: u32 = 0;
        while (step < 80) : (step += 1) {
            var gx: f32 = 0;
            var gz: f32 = 0;
            const h = sampleGrad(x, z, &gx, &gz);
            if (h < -2) break; // reached the sea
            dx = dx * inertia - gx * (1 - inertia);
            dz = dz * inertia - gz * (1 - inertia);
            const len = @sqrt(dx * dx + dz * dz);
            if (len < 1e-6) break;
            dx /= len;
            dz /= len;
            const ox = x;
            const oz = z;
            x += dx;
            z += dz;
            if (x < 1 or z < 1 or x >= lim or z >= lim) break;
            flow[at(@intFromFloat(ox), @intFromFloat(oz))] += water;

            var ngx: f32 = 0;
            var ngz: f32 = 0;
            const dh = sampleGrad(x, z, &ngx, &ngz) - h;
            const capacity = @max(-dh, minSlope) * speed * water * capacityK;
            if (sediment > capacity or dh > 0) {
                const amt = if (dh > 0) @min(dh, sediment) else (sediment - capacity) * depositK;
                sediment -= amt;
                deposit(ox, oz, amt);
            } else {
                const amt = @min((capacity - sediment) * erodeK, -dh);
                sediment += amt;
                deposit(ox, oz, -amt);
            }
            speed = @sqrt(@max(0, speed * speed - dh * gravity));
            water *= 1 - evaporate;
        }
    }
}

fn blur3() void {
    // one light smoothing pass removes single-cell spikes left by erosion
    var z: usize = 1;
    while (z < N - 1) : (z += 1) {
        var x: usize = 1;
        while (x < N - 1) : (x += 1) {
            const c = height[at(x, z)];
            const s = height[at(x - 1, z)] + height[at(x + 1, z)] + height[at(x, z - 1)] + height[at(x, z + 1)];
            height[at(x, z)] = c * 0.6 + s * 0.1;
        }
    }
}

export fn generate(seed: u32, droplets: u32) void {
    rng = if (seed == 0) 0x9e3779b9 else seed;
    var p: [256]u8 = undefined;
    for (&p, 0..) |*v, i| v.* = @intCast(i);
    var i: usize = 255;
    while (i > 0) : (i -= 1) {
        const j = rand() % @as(u32, @intCast(i + 1));
        const t = p[i];
        p[i] = p[j];
        p[j] = t;
    }
    for (0..512) |k| perm[k] = p[k & 255];

    for (0..N) |z| {
        for (0..N) |x| {
            const px = (@as(f32, @floatFromInt(x)) + 0.5) * CELL - WORLD * 0.5;
            const pz = (@as(f32, @floatFromInt(z)) + 0.5) * CELL - WORLD * 0.5;
            height[at(x, z)] = shape(px, pz);
            flow[at(x, z)] = 0;
        }
    }
    erode(droplets);
    blur3();
    blur3();
}

test "generate is deterministic and island-shaped" {
    generate(7, 2000);
    const corner = height[at(2, 2)];
    const centre = height[at(N / 2, N / 2)];
    try std.testing.expect(corner < 0); // ocean at the edge
    try std.testing.expect(centre > 10 and centre < 40); // plateau at the centre
    const a = height[at(300, 400)];
    generate(7, 2000);
    try std.testing.expectEqual(a, height[at(300, 400)]);
}
