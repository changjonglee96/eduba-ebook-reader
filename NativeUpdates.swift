import Foundation

struct ReleaseVersion: Comparable, Equatable {
    let parts: [Int]

    init?(_ tag: String) {
        let value = tag.first == "v" ? String(tag.dropFirst()) : tag
        let fields = value.split(separator: ".", omittingEmptySubsequences: false)
        guard fields.count == 3 else { return nil }
        let parts = fields.compactMap { field -> Int? in
            guard !field.isEmpty, field.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
            return Int(field)
        }
        guard parts.count == 3 else { return nil }
        self.parts = parts
    }

    static func < (lhs: Self, rhs: Self) -> Bool {
        lhs.parts.lexicographicallyPrecedes(rhs.parts)
    }
}

struct EdubaRelease: Decodable {
    private static let repository = "changjonglee96/eduba-ebook-reader"
    static let endpoint = URL(string: "https://api.github.com/repos/\(repository)/releases/latest")!
    let tag_name: String
    let html_url: URL
    let draft: Bool
    let prerelease: Bool

    var trustedPage: URL? {
        guard html_url.scheme == "https", html_url.host == "github.com", html_url.user == nil,
              html_url.password == nil, html_url.port == nil,
              html_url.path == "/\(Self.repository)/releases/tag/\(tag_name)" else { return nil }
        return html_url
    }

    func isNewer(than current: ReleaseVersion) -> Bool {
        guard !draft, !prerelease, let version = ReleaseVersion(tag_name),
              trustedPage != nil else { return false }
        return version > current
    }
}

struct UpdateNoticeState: Codable {
    var automatic = true
    var notifiedTag: String? = nil

    func allows(_ tag: String, manual: Bool) -> Bool {
        manual || (automatic && notifiedTag != tag)
    }

    mutating func record(_ tag: String, cancelled: Bool) {
        notifiedTag = tag
        if cancelled { automatic = false }
    }
}
