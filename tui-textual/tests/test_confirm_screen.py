from textual.app import App

from orchestrator_tui.screens.confirm import ConfirmScreen


class Harness(App):
    def __init__(self, message: str) -> None:
        super().__init__()
        self._message = message
        self.result = "UNSET"

    def on_mount(self) -> None:
        self.push_screen(ConfirmScreen(self._message), lambda r: setattr(self, "result", r))


async def test_confirm_screen_shows_the_message():
    app = Harness("Abandon 'Login'?")
    async with app.run_test() as pilot:
        await pilot.pause()
        msgs = [str(s.render()) for s in app.screen.query(".confirm-message")]
        assert any("Abandon 'Login'?" in m for m in msgs)


async def test_confirm_screen_confirms_on_y():
    app = Harness("ok?")
    async with app.run_test() as pilot:
        await pilot.pause()
        await pilot.press("y")
        await pilot.pause()
        assert app.result is True


async def test_confirm_screen_cancels_on_escape():
    app = Harness("ok?")
    async with app.run_test() as pilot:
        await pilot.pause()
        await pilot.press("escape")
        await pilot.pause()
        assert app.result is False


async def test_confirm_screen_defaults_focus_to_cancel():
    app = Harness("ok?")
    async with app.run_test() as pilot:
        await pilot.pause()
        # safe default: enter (on the focused button) should cancel, not confirm
        await pilot.press("enter")
        await pilot.pause()
        assert app.result is False
