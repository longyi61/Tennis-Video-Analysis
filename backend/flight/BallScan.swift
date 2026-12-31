import Foundation

// RGB24 frame stream. Normalized coordinates use pixel centres and top-left origin.
// Confidence ranks hypotheses within a frame, it is not a probability.
final class BallScanner {
    let w: Int, h: Int, count: Int
    private var previous: [UInt8]
    private var light: [UInt8]
    private var mask: [UInt8]
    private var first = true
    private let lowResolution: Bool
    private var streakMask: [UInt8]
    private var variation: [UInt8]

    init(_ width: Int, _ height: Int) {
        w = width; h = height; count = width * height
        previous = [UInt8](repeating: 0, count: count)
        light = previous
        mask = previous
        // Sub-HD footage often has only a few pixels per ball. A green
        // channel intensity trace survives when chroma has been discarded.
        lowResolution = min(width, height) < 900
        streakMask = lowResolution ? previous : []
        variation = lowResolution ? previous : []
    }

    // A passing ball increases brightness and green-blue contrast relative to
    // both adjacent reference frames, even when it looks like a pale streak.
    func scan(_ rgb: UnsafePointer<UInt8>, _ past: UnsafePointer<UInt8>, _ future: UnsafePointer<UInt8>) -> [String:[[Double]]] {
        for i in 0..<count {
            let k = i * 3
            let r = Int(rgb[k]), g = Int(rgb[k+1]), b = Int(rgb[k+2])
            let y = (r + g + g + b) >> 2
            light[i] = UInt8(y)
            // A small distant ball often loses its colour in 4:2:0 video.
            let gain = g - max(Int(past[k+1]), Int(future[k+1]))
            if lowResolution {
                let dr = r - max(Int(past[k]), Int(future[k]))
                let db = b - max(Int(past[k+2]), Int(future[k+2]))
                variation[i] = UInt8(max(abs(g - Int(past[k+1])), abs(g - Int(future[k+1]))))
                streakMask[i] = gain >= 9 && dr >= 4 && g >= 64 && gain-db >= -13 && r-g < 32 ? 1 : 0
            }
            if gain > 12 && g >= 100 && r < g+19 && g-b > -45 &&
                g-b - max(Int(past[k+1])-Int(past[k+2]),Int(future[k+1])-Int(future[k+2])) > 11 {
                mask[i] = 3
            } else if g >= 104 && r >= 67 && g-b >= 32 && r-b >= 14 && r-g < 39 && g-r < 123 {
                mask[i] = 2
            } else if y > 126 && (first ? y > 158 : y - Int(previous[i]) > 18) {
                mask[i] = 1
            } else {
                mask[i] = 0
            }
        }
        defer { swap(&previous, &light); first = false }
        var candidates = [[Double]]()
        var queue = [Int]()
        for seed in 0..<count where mask[seed] != 0 {
            let kind = mask[seed]
            mask[seed] = 0
            queue.append(seed)
            var x0 = w, y0 = h, x1 = 0, y1 = 0
            var n = 0, bright = 0, motion = 0, colour = 0, redBias = 0, sx = 0, sy = 0
            while let i = queue.popLast() {
                let x = i % w, y = i / w
                n += 1
                x0 = min(x0,x); x1 = max(x1,x)
                y0 = min(y0,y); y1 = max(y1,y)
                sx += x; sy += y
                bright += Int(light[i])
                motion += abs(Int(light[i]) - Int(previous[i]))
                if kind == 3 {
                    let j = i*3
                    let g = Int(rgb[j+1]), b = Int(rgb[j+2])
                    colour += g-b - max(Int(past[j+1])-Int(past[j+2]),Int(future[j+1])-Int(future[j+2]))
                    redBias += g - max(Int(past[j+1]),Int(future[j+1]))
                } else if kind == 2 {
                    redBias += Int(rgb[i*3]) - Int(rgb[i*3+1])
                    colour += min(Int(rgb[i*3]) + 20, Int(rgb[i*3+1])) - Int(rgb[i*3+2])
                }
                if x > 0 && mask[i-1] == kind { mask[i-1] = 0; queue.append(i-1) }
                if x+1 < w && mask[i+1] == kind { mask[i+1] = 0; queue.append(i+1) }
                if y > 0 && mask[i-w] == kind { mask[i-w] = 0; queue.append(i-w) }
                if y+1 < h && mask[i+w] == kind { mask[i+w] = 0; queue.append(i+w) }
            }
            let a = x1-x0+1, b = y1-y0+1, small = min(a,b), large = max(a,b)
            guard n >= 2, large <= (kind == 1 ? 38 : 82), large <= 10*small, n*4 >= a*b else { continue }
            let cx = (x0+x1)/2, cy = (y0+y1)/2
            let gap = max(2,small/2)
            let l = max(0,x0-gap), r = min(w-1,x1+gap), u = max(0,y0-gap), d = min(h-1,y1+gap)
            // A local ring favours bright isolated dots over court markings and moving edges.
            let avg = bright/n
            let ring = [u*w+l, u*w+cx, u*w+r, cy*w+l, cy*w+r, d*w+l, d*w+cx, d*w+r]
            var dark = 0, delta = 0
            for j in ring {
                let gap = avg - Int(light[j])
                delta += gap
                if gap > 13 { dark += 1 }
            }
            let contrast = min(1.0,max(0.0,Double(delta)/600))
            let movement = first ? 0.50 : min(1.0,Double(motion)/Double(n*60))
            let roundness = sqrt(Double(small)/Double(large))
            let volume = min(1.0,Double(n)/7)
            var quality: Double
            var temporal = 0.0
            if kind == 3 {
                let chroma = min(1.0,Double(colour)/Double(n*52))
                let change = min(1.0,Double(redBias)/Double(n*80))
                let support = min(1.0,Double(n)/12)
                temporal = (0.4*chroma + 0.33*change + 0.17*contrast + 0.10*Double(dark)/8) * (0.58+0.42*support)
                if dark < 4 || small > max(14,h/45) { temporal *= 0.55 }
                quality = 0.22+0.77*temporal
            } else if kind == 2 {
                guard dark >= 4 || colour > n*75, avg > 94 else { continue }
                let yellow = min(1.0,Double(colour)/Double(n*106))
                quality = 0.28*yellow + 0.15*contrast + 0.12*roundness + 0.10*volume + 0.35*movement
                // Sunlit skin, clay and wood often satisfy the basic yellow threshold.
                if redBias > 8*n { quality *= 0.56 }
                if !first && motion < n*7 { quality *= 0.38 }
            } else {
                guard dark >= 6, contrast > 0.26, avg > 136 else { continue }
                quality = 0.17*contrast + 0.15*roundness + 0.10*volume + 0.23*movement
                if dark < 8 { quality *= 0.78 }
            }
            if quality > 0.20 {
                candidates.append([(Double(sx)/Double(n)+0.5)/Double(w),
                                   (Double(sy)/Double(n)+0.5)/Double(h), quality, temporal])
            }
        }
        candidates.sort { $0[2]+0.5*$0[3] > $1[2]+0.5*$1[3] }
        var output = [[Double]]()
        for p in candidates {
            if output.contains(where: { abs($0[0]-p[0])*Double(w)<4 && abs($0[1]-p[1])*Double(h)<4 }) { continue }
            output.append(p)
            if output.count == 30 { break }
        }
        if lowResolution {
            return ["balls":output, "streaks":isolatedStreaks(rgb, past, future)]
        }
        return ["balls":output]
    }

    // Suppress isolated pixels on a player or other moving edges by
    // measuring how much of the surrounding region is stationary.
    private func isolatedStreaks(_ rgb: UnsafePointer<UInt8>, _ past: UnsafePointer<UInt8>, _ future: UnsafePointer<UInt8>) -> [[Double]] {
        var candidates = [[Double]](), queue = [Int]()
        for seed in 0..<count where streakMask[seed] != 0 {
            streakMask[seed] = 0
            queue.append(seed)
            var x0 = w, y0 = h, x1 = 0, y1 = 0
            var n = 0, colour = 0, change = 0, sx = 0, sy = 0
            while let i = queue.popLast() {
                let x = i % w, y = i / w, j = i*3
                n += 1
                x0 = min(x0,x); x1 = max(x1,x)
                y0 = min(y0,y); y1 = max(y1,y)
                sx += x; sy += y
                let g = Int(rgb[j+1]), b = Int(rgb[j+2])
                colour += g-b - max(Int(past[j+1])-Int(past[j+2]),Int(future[j+1])-Int(future[j+2]))
                change += g - max(Int(past[j+1]),Int(future[j+1]))
                if x > 0 && streakMask[i-1] != 0 { streakMask[i-1] = 0; queue.append(i-1) }
                if x+1 < w && streakMask[i+1] != 0 { streakMask[i+1] = 0; queue.append(i+1) }
                if y > 0 && streakMask[i-w] != 0 { streakMask[i-w] = 0; queue.append(i-w) }
                if y+1 < h && streakMask[i+w] != 0 { streakMask[i+w] = 0; queue.append(i+w) }
            }
            let a = x1-x0+1, b = y1-y0+1, small = min(a,b), large = max(a,b)
            guard n >= 4, small >= 2, large <= max(36,h/20), large <= 7*small, n*4 >= a*b else { continue }
            let gain = Double(change)/Double(n)
            let tint = Double(colour)/Double(n)
            let pad = max(7,min(14,small*2))
            let l = max(0,x0-pad), r = min(w-1,x1+pad), u = max(0,y0-pad), d = min(h-1,y1+pad)
            var quiet = 0, total = 0
            for yy in stride(from:u,through:d,by:2) {
                for xx in stride(from:l,through:r,by:2) {
                    if xx >= x0-1 && xx <= x1+1 && yy >= y0-1 && yy <= y1+1 { continue }
                    let dv = variation[yy*w+xx]
                    if dv < 13 { quiet += 1 }
                    total += 1
                }
            }
            let isolation = Double(quiet)/Double(max(total,1))
            let support = min(1.0,Double(n)/14.0)
            let intensity = min(1.0,(gain - 7.0)/28.0)
            let hue = min(1.0,max(0,tint/52))
            let extent = min(1.0,Double(n)*2.0/Double(a*b))
            let shape = min(1.0,Double(small)*2.0/Double(large))
            let proximity = min(1.0,max(0,(isolation-0.63)/0.36))
            let q = (0.23 + 0.27*intensity + 0.18*support + 0.07*extent + 0.06*shape + 0.19*hue) * (0.30 + 0.70*proximity)
            guard q > 0.22 else { continue }
            candidates.append([(Double(sx)/Double(n)+0.5)/Double(w),
                               (Double(sy)/Double(n)+0.5)/Double(h), q])
        }
        candidates.sort { $0[2] > $1[2] }
        var output = [[Double]]()
        for p in candidates {
            if output.contains(where: { abs($0[0]-p[0])*Double(w)<4 && abs($0[1]-p[1])*Double(h)<4 }) { continue }
            output.append(p)
            if output.count == 16 { break }
        }
        return output
    }
}

func runBallScan() throws {
    let args = CommandLine.arguments
    guard args.count == 3, let width = Int(args[1]), let height = Int(args[2]),
          (1...8192).contains(width), (1...8192).contains(height), width*height <= 24000000 else { exit(2) }
    let tracker = BallScanner(width,height)
    let input = FileHandle.standardInput
    let length = width * height * 3
    // Bounded look-ahead. Preserve all timestamps at clip boundaries.
    var window = [Data]()
    let gap = 4
    var index = 0, eof = false
    while !eof || index < window.count {
      while !eof && window.count <= index+gap {
        var data = Data()
        data.reserveCapacity(length)
        while data.count < length {
            guard let chunk = try input.read(upToCount:length-data.count), !chunk.isEmpty else {
                if data.isEmpty { eof = true; break }
                exit(3)
            }
            data.append(chunk)
        }
        if !data.isEmpty { window.append(data) }
      }
      if index == window.count { break }
      try autoreleasepool {
            let points = window[index].withUnsafeBytes { bytes in
                window[max(0,index-gap)].withUnsafeBytes { before in
                    window[min(window.count-1,index+gap)].withUnsafeBytes { after in
                        tracker.scan(bytes.bindMemory(to:UInt8.self).baseAddress!,
                                     before.bindMemory(to:UInt8.self).baseAddress!,
                                     after.bindMemory(to:UInt8.self).baseAddress!)
                    }
                }
            }
            var json = try JSONSerialization.data(withJSONObject:points)
            json.append(10)
            try FileHandle.standardOutput.write(contentsOf:json)
      }
      if index >= gap { window.removeFirst() } else { index += 1 }
    }
}
do { try runBallScan() } catch { exit(1) }
