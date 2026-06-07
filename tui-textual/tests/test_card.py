from orchestrator_tui.card import build_card, parse_card


def test_build_task_card_has_fields_and_section_blocks():
    card = build_card(
        {"title": "Login", "priority": "HIGH", "complexity": 3, "summary": "do", "description": ""},
        [{"title": "Implementation Plan", "content": "body"}],
        "task",
    )
    assert "title: Login" in card
    assert "complexity: 3" in card
    assert "\n---\n" in card
    assert "## Implementation Plan" in card
    assert "body" in card


def test_build_feature_card_uses_name_and_has_no_complexity():
    card = build_card(
        {"name": "Auth", "priority": "LOW", "summary": "s", "description": ""}, [], "feature"
    )
    assert "name: Auth" in card
    assert "complexity" not in card
    assert "---" not in card  # no sections → no separator


def test_round_trip_task_card_recovers_fields_and_sections():
    card = build_card(
        {"title": "Login", "priority": "HIGH", "complexity": 3, "summary": "do", "description": "d"},
        [{"title": "Plan", "content": "line1\nline2"}, {"title": "Verify", "content": "ok"}],
        "task",
    )
    parsed = parse_card(card)
    assert parsed["fields"]["title"] == "Login"
    assert parsed["fields"]["complexity"] == 3  # coerced to int
    assert parsed["sections"] == {"Plan": "line1\nline2", "Verify": "ok"}


def test_parse_card_without_separator_has_empty_sections():
    parsed = parse_card("title: X\npriority: LOW\n")
    assert parsed["fields"]["title"] == "X"
    assert parsed["sections"] == {}
