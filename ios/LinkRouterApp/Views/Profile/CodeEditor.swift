import SwiftUI
import UIKit

/// A JavaScript editor: monospaced, no smart quotes or autocorrect, with
/// lightweight syntax highlighting (keywords, strings, numbers, comments).
struct CodeEditor: UIViewRepresentable {
    @Binding var text: String
    var isEditable: Bool = true

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.isEditable = isEditable
        view.autocapitalizationType = .none
        view.autocorrectionType = .no
        view.spellCheckingType = .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.keyboardType = .asciiCapable
        view.backgroundColor = .clear
        view.alwaysBounceVertical = true
        view.textContainerInset = UIEdgeInsets(top: 12, left: 8, bottom: 12, right: 8)
        view.keyboardDismissMode = .interactive
        view.attributedText = CodeHighlighter.highlight(text)
        view.typingAttributes = CodeHighlighter.baseAttributes
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        view.isEditable = isEditable
        if view.text != text {
            let selection = view.selectedRange
            view.attributedText = CodeHighlighter.highlight(text)
            view.selectedRange = NSRange(location: min(selection.location, (text as NSString).length), length: 0)
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    final class Coordinator: NSObject, UITextViewDelegate {
        var text: Binding<String>

        init(text: Binding<String>) { self.text = text }

        func textViewDidChange(_ view: UITextView) {
            let selection = view.selectedRange
            let value = view.text ?? ""
            view.attributedText = CodeHighlighter.highlight(value)
            view.selectedRange = selection
            view.typingAttributes = CodeHighlighter.baseAttributes
            text.wrappedValue = value
        }

        /// Tab key and auto-indent after newlines.
        func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText replacement: String) -> Bool {
            guard replacement == "\n" else { return true }
            let content = (view.text ?? "") as NSString
            let lineStart = content.lineRange(for: NSRange(location: range.location, length: 0)).location
            let line = content.substring(with: NSRange(location: lineStart, length: range.location - lineStart))
            var indent = String(line.prefix { $0 == " " || $0 == "\t" })
            if line.trimmingCharacters(in: .whitespaces).hasSuffix("{") { indent += "  " }
            guard let target = textRange(in: view, range) else { return true }
            view.replace(target, withText: "\n" + indent)
            textViewDidChange(view)
            return false
        }

        private func textRange(in view: UITextView, _ range: NSRange) -> UITextRange? {
            guard let start = view.position(from: view.beginningOfDocument, offset: range.location),
                  let end = view.position(from: start, offset: range.length) else { return nil }
            return view.textRange(from: start, to: end)
        }
    }
}

enum CodeHighlighter {
    static let font = UIFont.monospacedSystemFont(ofSize: 14, weight: .regular)

    static var baseAttributes: [NSAttributedString.Key: Any] {
        [.font: font, .foregroundColor: UIColor.label]
    }

    private static let keywords = [
        "function", "return", "const", "let", "var", "if", "else", "for", "while", "of", "in", "new", "null",
        "undefined", "true", "false", "typeof", "switch", "case", "break", "continue", "default", "try", "catch", "throw",
    ]

    private static let rules: [(NSRegularExpression, UIColor)] = {
        var list: [(NSRegularExpression, UIColor)] = []
        func add(_ pattern: String, _ color: UIColor, _ options: NSRegularExpression.Options = []) {
            if let regex = try? NSRegularExpression(pattern: pattern, options: options) { list.append((regex, color)) }
        }
        add("\\b(\(keywords.joined(separator: "|")))\\b", .systemPink)
        add("\\b\\d+(\\.\\d+)?\\b", .systemOrange)
        add("\\b(URL|URLSearchParams|console|Math|JSON|String|Number|Array|Object|RegExp|decodeURIComponent|encodeURIComponent)\\b", .systemTeal)
        add("\"(?:[^\"\\\\\\n]|\\\\.)*\"|'(?:[^'\\\\\\n]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`", .systemGreen)
        add("//[^\\n]*|/\\*[\\s\\S]*?\\*/", .secondaryLabel)
        return list
    }()

    static func highlight(_ text: String) -> NSAttributedString {
        let result = NSMutableAttributedString(string: text, attributes: baseAttributes)
        let range = NSRange(location: 0, length: (text as NSString).length)
        // Large files stay plain so typing stays fast.
        guard range.length < 30_000 else { return result }
        for (regex, color) in rules {
            for match in regex.matches(in: text, range: range) {
                result.addAttribute(.foregroundColor, value: color, range: match.range)
            }
        }
        return result
    }
}

/// Full-screen code editor with a help note, used for converters' "when to open" code.
struct CodeEditorScreen: View {
    let title: String
    @Binding var code: String
    let placeholder: String
    let help: String

    var body: some View {
        VStack(spacing: 0) {
            Text(help)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            Divider()
            CodeEditor(text: $code)
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Insert Example") { code = placeholder }
                    Button("Clear", role: .destructive) { code = "" }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
    }
}
