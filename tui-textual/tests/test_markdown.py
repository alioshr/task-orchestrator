from orchestrator_tui.markdown import make_parser


def test_single_newlines_become_hard_breaks():
    # Textual's Markdown renders softbreak tokens as spaces; section bodies are
    # authored line-by-line in a TextArea, so a newline must mean a line break.
    md = make_parser()
    tokens = md.parse("as\nda\nsd")
    inline = next(t for t in tokens if t.type == "inline")
    kinds = [c.type for c in inline.children]
    assert "hardbreak" in kinds
    assert "softbreak" not in kinds


def test_blank_line_paragraphs_still_work():
    md = make_parser()
    tokens = md.parse("para one\n\npara two")
    assert sum(1 for t in tokens if t.type == "paragraph_open") == 2
