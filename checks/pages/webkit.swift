// Tries pages in WebKit, the engine of Safari and of every browser on an iPhone, on
// a Mac with Xcode or its command line tools. `browser.mjs --webkit` starts it, and
// gives it on the standard input
//
//   { "pages": [address, …], "sizes": [[width, height], …], "wide": script,
//     "limit": seconds, "together": count, "before": script, "shots": [[file, …], …] }
//
// where `wide` returns what is wider than the screen, `limit` is how long a page may
// take to load at one size, `together` how many pages are open at once, `before` runs in
// each page before its own scripts, if it is given, and `shots` has a file for each page
// and size, or is empty. It writes a line of JSON for each problem,
// [page, size, check, what, the address that it is about or nothing], and {"tried": count} at its end. Nothing but the
// server of the first page is reached.
import WebKit

struct Asked: Decodable {
  let pages: [URL]
  let sizes: [[Double]]
  let wide: String
  let limit: Double
  let together: Int
  let before: String?
  let shots: [[String]]
}

// Notes what fails. What is blocked or missing tells its element, and nobody else.
let notes = """
  window.__wrong = [];
  addEventListener("error", (e) => {
    const from = e.target?.currentSrc || e.target?.src || e.target?.href;
    __wrong.push(from ? ["load", String(from)] : ["script", String(e.message)]);
  }, true);
  addEventListener("unhandledrejection", (e) => __wrong.push(["script", String(e.reason)]));
  addEventListener("securitypolicyviolation", (e) => __wrong.push(["script", `${e.violatedDirective} blocks ${e.blockedURI}`, String(e.blockedURI)]));
  """

func write(_ value: Any) {
  let line = try! JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes])
  FileHandle.standardOutput.write(line + Data("\n".utf8))
}

func fail(_ why: String) -> Never {
  FileHandle.standardError.write(Data("webkit.swift: \(why)\n".utf8))
  exit(2)
}

/// Whether every point of a picture has the same colour.
func isBlank(_ picture: NSBitmapImageRep) -> Bool {
  guard let bytes = picture.bitmapData else { return true }
  let size = picture.bitsPerPixel / 8
  for y in 0..<picture.pixelsHigh {
    let row = bytes + y * picture.bytesPerRow
    for x in 0..<picture.pixelsWide where memcmp(bytes, row + x * size, size) != 0 { return false }
  }
  return true
}

@MainActor
final class Page: NSObject, WKNavigationDelegate {
  let view: WKWebView
  let window: NSWindow
  var loaded: CheckedContinuation<String?, Never>?

  init(_ rules: WKContentRuleList, before: String?) {
    let settings = WKWebViewConfiguration()
    settings.websiteDataStore = .nonPersistent()
    settings.userContentController.add(rules)
    settings.userContentController.addUserScript(
      WKUserScript(source: notes, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    if let before {
      settings.userContentController.addUserScript(
        WKUserScript(source: before, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    let place = NSRect(x: 0, y: 0, width: 800, height: 600)
    view = WKWebView(frame: place, configuration: settings)
    window = NSWindow(contentRect: place, styleMask: .borderless, backing: .buffered, defer: false)
    super.init()
    window.contentView = view
    window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
    view.navigationDelegate = self
    // A page that nobody sees draws nothing, so it is told that it is seen.
    let seen = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    if view.responds(to: seen) {
      typealias Call = @convention(c) (AnyObject, Selector, Bool) -> Void
      unsafeBitCast(view.method(for: seen), to: Call.self)(view, seen, false)
    }
    window.orderFrontRegardless()
  }

  func end(_ why: String?) {
    loaded?.resume(returning: why)
    loaded = nil
  }
  func webView(_ view: WKWebView, didFinish _: WKNavigation!) { end(nil) }
  func webView(_ view: WKWebView, didFail _: WKNavigation!, withError error: Error) { end("\(error.localizedDescription)") }
  func webView(_ view: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) {
    end("\(error.localizedDescription)")
  }
  func webViewWebContentProcessDidTerminate(_: WKWebView) { end("the page crashed") }

  /// Loads a page at one size, and returns each problem with its check.
  func `try`(_ page: URL, _ size: [Double], limit: Double, wide: String, shot: String?) async -> [(String, String, String)] {
    window.setContentSize(NSSize(width: size[0], height: size[1]))
    let timer = Task {
      try await Task.sleep(for: .seconds(limit))
      self.end("it did not load within \(Int(limit)) s")
    }
    let why = await withCheckedContinuation { done in
      loaded = done
      view.load(URLRequest(url: page, cachePolicy: .reloadIgnoringLocalCacheData))
    }
    timer.cancel()
    if let why { return [("errors", why, "")] }
    try? await Task.sleep(for: .milliseconds(400))
    var found: [(String, String, String)] = []
    do {
      if let over = try await view.evaluateJavaScript(wide) as? String, !over.isEmpty { found.append(("width", over, "")) }
      for one in try await view.evaluateJavaScript("window.__wrong") as? [[String]] ?? [] {
        let other = one[0] == "load" && URL(string: one[1])?.host() != page.host()
        let address = one[0] == "load" ? one[1] : one.count > 2 ? one[2] : ""
        found.append(
          other ? ("hosts", one[1], address) : ("errors", one[0] == "load" ? "\(one[1]) is missing or blocked" : one[1], address))
      }
      let image = try await view.takeSnapshot(configuration: nil)
      guard let data = image.tiffRepresentation, let picture = NSBitmapImageRep(data: data) else {
        return found + [("blank", "no picture", "")]
      }
      if isBlank(picture) { found.append(("blank", "nothing to see", "")) }
      if let shot { try picture.representation(using: .png, properties: [:])?.write(to: URL(filePath: shot)) }
    } catch {
      found.append(("errors", error.localizedDescription, ""))
    }
    return found
  }
}

@MainActor
func main() async {
  let asked: Asked
  do {
    asked = try JSONDecoder().decode(Asked.self, from: FileHandle.standardInput.readToEnd() ?? Data())
  } catch { fail("what is asked can't be read: \(error)") }
  guard let first = asked.pages.first, let host = first.host(), asked.sizes.allSatisfy({ $0.count == 2 }) else {
    fail("no page, or a size is not [width, height]")
  }
  // A blob of the page has the address of the page in its own.
  let origin = "^(blob:)?http://" + NSRegularExpression.escapedPattern(for: host) + "[:/]"
  let own = String(decoding: try! JSONEncoder().encode(origin), as: UTF8.self)
  let rules = """
    [{"trigger": {"url-filter": ".*"}, "action": {"type": "block"}},
     {"trigger": {"url-filter": \(own)}, "action": {"type": "ignore-previous-rules"}}]
    """
  let list: WKContentRuleList
  do {
    guard let made = try await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "own", encodedContentRuleList: rules)
    else { fail("nothing keeps the pages from other hosts") }
    list = made
  } catch { fail("nothing keeps the pages from other hosts: \(error)") }

  var next = 0
  var tried = 0
  await withTaskGroup(of: Void.self) { group in
    for _ in 0..<min(asked.together, asked.pages.count) {
      group.addTask { @MainActor in
        let page = Page(list, before: asked.before)
        while next < asked.pages.count {
          let index = next
          next += 1
          for (at, size) in asked.sizes.enumerated() {
            let shot = asked.shots.isEmpty ? nil : asked.shots[index][at]
            for (check, what, about) in await page.try(asked.pages[index], size, limit: asked.limit, wide: asked.wide, shot: shot) {
              write([index, at, check, what, about])
            }
            tried += 1
          }
        }
      }
    }
  }
  write(["tried": tried])
  exit(0)
}

let app = NSApplication.shared
// What a page shows never depends on the settings of this machine.
app.appearance = NSAppearance(named: .aqua)
app.setActivationPolicy(.prohibited)
Task { await main() }
app.run()
