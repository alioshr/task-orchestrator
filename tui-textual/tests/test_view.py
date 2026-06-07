from orchestrator_tui.view import feature_label, task_label


def test_task_label_shows_title_status_and_priority():
    label = task_label({"title": "Login", "status": "NEW", "priority": "HIGH"})
    assert "Login" in label.plain
    assert "NEW" in label.plain
    assert "HIGH" in label.plain


def test_feature_label_shows_name_and_status():
    label = feature_label({"name": "Auth", "status": "ACTIVE", "priority": "LOW"})
    assert "Auth" in label.plain
    assert "ACTIVE" in label.plain


def test_status_is_styled_by_status_color():
    # the status span carries a color style (not the default), proving the badge
    # is colored rather than plain text.
    label = task_label({"title": "X", "status": "ACTIVE", "priority": "LOW"})
    active_spans = [s for s in label.spans if "ACTIVE" in label.plain[s.start : s.end]]
    assert active_spans, "status text should be a styled span"
    assert any(s.style for s in active_spans)
