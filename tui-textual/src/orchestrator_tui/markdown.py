"""A Markdown parser that honours single newlines as line breaks.

Section bodies are authored line-by-line in a plain TextArea, so a newline is
meant literally. CommonMark (and Textual's Markdown widget, which maps
``softbreak`` tokens to a space) would otherwise fold single newlines together.
markdown-it's ``breaks`` *option* only changes its own HTML renderer — which
Textual bypasses — so we rewrite ``softbreak`` tokens to ``hardbreak`` at the
token level instead. Textual renders ``hardbreak`` as a real newline.
"""

from __future__ import annotations

from markdown_it import MarkdownIt


def _hardbreaks(state) -> None:
    for token in state.tokens:
        if token.type == "inline" and token.children:
            for child in token.children:
                if child.type == "softbreak":
                    child.type = "hardbreak"


def make_parser() -> MarkdownIt:
    md = MarkdownIt("gfm-like")
    md.core.ruler.push("hardbreaks", _hardbreaks)
    return md
