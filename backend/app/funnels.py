"""
Which ULTEX funnel each campaign feeds, so the report can say where the leads went.

Two kinds of rule, checked in order:
  - a whole ad account belongs to one funnel (account id, with or without act_)
  - a campaign belongs to a funnel when its name contains the text given
    (case and spacing ignored), whatever the account

Campaigns that match nothing are shown as « Autre ».
"""

from __future__ import annotations

import re

# Whole ad accounts.
ACCOUNT_FUNNELS: dict[str, str] = {
    "1791621761306615": "Funnel Anass",
}

# Campaign names (in the « Ultex 3rd » ad account).
CAMPAIGN_FUNNELS: list[tuple[str, str]] = [
    ("new lead gen 3/9 posts", "Funnel Google Sheet"),
    ("lead gen machin agricole 6/11", "Funnel Agricole"),
]

OTHER = {"fr": "Autre", "en": "Other"}


def _norm(text: str | None) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def funnel_of(account_id: str | None, campaign_name: str | None, lang: str = "fr") -> str:
    act = (account_id or "").removeprefix("act_")
    if act in ACCOUNT_FUNNELS:
        return ACCOUNT_FUNNELS[act]
    name = _norm(campaign_name)
    for needle, funnel in CAMPAIGN_FUNNELS:
        if _norm(needle) in name:
            return funnel
    return OTHER.get(lang, OTHER["fr"])
