import Vision
import CoreML
import Foundation
import CoreVideo

// Vision receives 256² BGRA on CPU. The ball detector sees the full 512² image.
let side = 256, frameBytes = Tracker.side * Tracker.side * 4
let names : [(VNHumanBodyPoseObservation.JointName, String)] = [
    (.nose,"nose"),
    (.leftShoulder,"lShoulder"),(.rightShoulder,"rShoulder"),
    (.leftElbow,"lElbow"),(.rightElbow,"rElbow"),
    (.leftWrist,"lWrist"),(.rightWrist,"rWrist"),
    (.leftHip,"lHip"),(.rightHip,"rHip"),
    (.leftKnee,"lKnee"),(.rightKnee,"rKnee"),
    (.leftAnkle,"lAnkle"),(.rightAnkle,"rAnkle")
]
func fail(_ reason: String, _ status: Int32) -> Never {
    FileHandle.standardError.write(Data("pose: \(reason)\n".utf8))
    exit(status)
}
func run() throws {
    var out: CVPixelBuffer?
    guard CVPixelBufferCreate(kCFAllocatorDefault, side, side, kCVPixelFormatType_32BGRA, nil, &out) == kCVReturnSuccess, let buffer=out else {fail("cannot create pixel buffer",2)}
    let req=VNDetectHumanBodyPoseRequest()
    if #available(macOS 14.0, *) {
        for (stage,devices) in try req.supportedComputeStageDevices {
            for device in devices {
                if case .cpu = device { req.setComputeDevice(device,for:stage) }
            }
        }
    } else {
        req.usesCPUOnly = true
    }
    let input = FileHandle.standardInput
    let tracker = Tracker()
    while true {
        var bytes = Data()
        while bytes.count < frameBytes {
            guard let chunk = try input.read(upToCount:frameBytes - bytes.count), !chunk.isEmpty else {
                if bytes.isEmpty { return }
                fail("incomplete BGRA frame: \(bytes.count) of \(frameBytes) bytes",3)
            }
            bytes.append(chunk)
        }
        try autoreleasepool {
            guard CVPixelBufferLockBaseAddress(buffer,[]) == kCVReturnSuccess,
                  let dest = CVPixelBufferGetBaseAddress(buffer) else {fail("pixel buffer unavailable",4)}
            let row = CVPixelBufferGetBytesPerRow(buffer)
            let balls = bytes.withUnsafeBytes { src -> [[Double]] in
                let pixels = src.bindMemory(to: UInt32.self)
                for y in 0..<side {
                    let line = dest.advanced(by:y*row).assumingMemoryBound(to: UInt32.self)
                    for x in 0..<side { line[x] = pixels[(y*Tracker.side + x)*2] }
                }
                return tracker.update(src.bindMemory(to: UInt8.self).baseAddress!)
            }
            CVPixelBufferUnlockBaseAddress(buffer,[])
            try VNImageRequestHandler(cvPixelBuffer:buffer,orientation:.up,options:[:]).perform([req])
            var poses = [[String:[Double]]]()
            for obs in req.results ?? [] {
                let joints = try obs.recognizedPoints(.all)
                var pose = [String:[Double]]()
                for (name,key) in names {
                    guard let p=joints[name], p.confidence > 0 else { continue }
                    pose[key] = [Double(p.location.x), Double(1-p.location.y), Double(p.confidence)]
                }
                poses.append(pose)
            }
            let frame: [String: Any] = ["people": poses, "balls": balls, "motion": tracker.motion]
            var json = try JSONSerialization.data(withJSONObject:frame)
            json.append(10)
            try FileHandle.standardOutput.write(contentsOf:json)
        }
    }
}
do { try run() } catch {fail(error.localizedDescription,1)}
