import Foundation

// Small moving yellow-green regions are possible balls, not confirmed contacts.
final class Tracker {
    static let side = 512
    let size = Tracker.side * Tracker.side
    var last = [UInt8](repeating: 0, count: 512 * 512)
    var light = [UInt8](repeating: 0, count: 512 * 512)
    var marked = [Bool](repeating: false, count: 512 * 512)
    var motion = 0.0
    var first = true

    func update(_ src: UnsafePointer<UInt8>) -> [[Double]] {
        let n = Tracker.side
        var activity = 0
        for i in 0..<size {
            let k = i * 4
            let b = Int(src[k]), g = Int(src[k+1]), r = Int(src[k+2])
            light[i] = UInt8((2*g + r + b) >> 2)
            activity += max(0, abs(Int(light[i]) - Int(last[i])) - 12)
            marked[i] = g > 138 && r > 100 && g-b > 42 && r-b > 32 && g-r > -32 && g-r < 92
        }
        defer { swap(&last, &light) }
        if first { first = false; return [] }
        motion = Double(activity) / Double(size)
        var output: [[Double]] = []
        var stack = [Int]()
        for seed in 0..<size where marked[seed] {
            stack.append(seed)
            marked[seed] = false
            var minX = n, maxX = 0, minY = n, maxY = 0, diff = 0, pixels = 0
            while let i = stack.popLast() {
                let x = i % n, y = i / n
                minX = min(x,minX); maxX = max(x,maxX); minY = min(y,minY); maxY = max(y,maxY)
                diff += abs(Int(light[i]) - Int(last[i]))
                pixels += 1
                if x == 0 || x == n-1 || y == 0 || y == n-1 { continue }
                for j in [i-1, i+1, i-n, i+n] where marked[j] {
                    marked[j] = false
                    stack.append(j)
                }
            }
            let w = maxX - minX + 1, h = maxY - minY + 1
            guard pixels >= 4, max(w,h) <= 30, max(w,h) <= 2*min(w,h),
                  pixels * 2 >= w*h, diff > pixels * 24 else { continue }
            let score = min(1.0, Double(diff) / Double(pixels*95)) * min(1.0, Double(pixels)/10)
                * Double(min(w,h))/Double(max(w,h))
            output.append([Double(minX+maxX+1)/Double(n*2), Double(minY+maxY+1)/Double(n*2), score])
        }
        return Array(output.sorted { $0[2] > $1[2] }.prefix(6))
    }
}
