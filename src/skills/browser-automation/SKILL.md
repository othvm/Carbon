# Universal Multi-Browser Control & Live Chat Reader

## Overview
Full unrestricted browser automation and live session control across **ALL browsers installed on Windows** (Google Chrome, Microsoft Edge, Brave, Opera, Vivaldi, Comet, Mozilla Firefox, Playwright Chromium, WebKit), via either live CDP session attachment (reusing Othman's logged-in sessions!) or managed multi-engine launch. Supports navigation, DOM inspection, clicking, typing, scrolling, arbitrary JavaScript evaluation, screenshot capture, and live chat/social transcript extraction.

## Triggers
- browser
- chrome
- edge
- brave
- firefox
- comet
- opera
- webkit
- cdp
- web
- website
- url
- click
- scroll
- screenshot web
- whatsapp web
- telegram web
- متصفح
- كروم
- ايدج
- فايرفوكس
- كوميت
- ويب
- موقع
- صفحة
- اضغط

## Tools
- `browser_list_installed`: Auto-detects all installed Windows browsers and Playwright engines.
- `browser_connect_or_launch`: Attaches to a running CDP browser (`http://127.0.0.1:9222`) or launches any browser (`chrome`, `edge`, `brave`, `firefox`, `webkit`, `chromium`, or custom path, headless or visible).
- `browser_navigate_and_read`: Navigates to a URL and extracts title, page text, and interactive elements (buttons, links, inputs).
- `browser_interact`: Clicks elements, fills/types inputs, presses keys, or scrolls pages.
- `browser_evaluate`: Runs custom JavaScript on the current page DOM and returns structured JSON.
- `browser_screenshot`: Captures viewport or full-page screenshot into `workspace/artifacts/`.
- `browser_read_social_chat`: Reads visible messages from web messengers (WhatsApp Web, Telegram Web, Discord, Messenger, X) for analysis.
