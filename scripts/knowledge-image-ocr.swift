import Foundation
import ImageIO
import Vision

func recognize(_ path: String) -> String {
    let url = URL(fileURLWithPath: path)
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600,
    ]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        return ""
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    do {
        try VNImageRequestHandler(cgImage: image).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        return String(lines.joined(separator: " ").prefix(1200))
    } catch {
        return ""
    }
}

for path in CommandLine.arguments.dropFirst() {
    let encoded = try autoreleasepool { try JSONEncoder().encode(recognize(path)) }
    FileHandle.standardOutput.write(encoded + Data([0x0a]))
}
