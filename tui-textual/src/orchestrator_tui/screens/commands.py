"""Command-palette providers for the board.

`CardCommands` makes every feature and task fuzzy-searchable from `ctrl+p`:
pick one and the board cursor jumps to it (which drives the detail pane). The
provider is glue — it leans on the board screen's `card_choices()` / `focus_card()`.
"""

from __future__ import annotations

from functools import partial

from textual.command import DiscoveryHit, Hit, Hits, Provider


class CardCommands(Provider):
    async def discover(self) -> Hits:
        for choice in self.screen.card_choices():
            yield DiscoveryHit(
                choice["label"],
                partial(self.screen.focus_card, choice["id"]),
                help=f"Jump to {choice['kind']}",
            )

    async def search(self, query: str) -> Hits:
        matcher = self.matcher(query)
        for choice in self.screen.card_choices():
            score = matcher.match(choice["label"])
            if score > 0:
                yield Hit(
                    score,
                    matcher.highlight(choice["label"]),
                    partial(self.screen.focus_card, choice["id"]),
                    text=choice["label"],
                    help=f"Jump to {choice['kind']}",
                )
