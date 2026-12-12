# Gmail email processor

This Node.js script checks individual messages in one Gmail label. It matches a literal `|` anywhere in the subject. `ACTION=move` adds the destination label and removes the source label, keeping any other labels. `ACTION=trash` sends matching messages to Gmail Trash.

## Setup and run

1. Run `npm ci` and `cp .env.example .env`.
2. Enter your full Gmail address and a Google app password in `.env`. App passwords require 2-Step Verification and may be unavailable for some accounts. [Google’s app password instructions](https://support.google.com/mail/answer/185833)
3. Set `SOURCE_LABEL` to the exact label name, such as `Orders/Incoming` for a nested label. For `ACTION=move`, create the destination label in Gmail and set `DESTINATION_LABEL` to its full name. You can also use `INBOX` as the move source. Make sure the labels are visible in IMAP. For `ACTION=trash`, the script finds the Gmail Trash folder automatically. [Gmail IMAP labels and special folders](https://developers.google.com/workspace/gmail/imap/imap-extensions)
4. Run `npm start` to preview the matched subjects and count.
5. Run `npm start -- --apply` to apply the selected action.

Keep `.env` private. If an apply run stops with an error, some messages may already have been processed. You can run the preview again to see which matching messages are still in the source label.

## Open from Finder on macOS

After running `npm ci` and setting up `.env`, double-click `Run Gmail Processor.command` in Finder. Terminal previews the matching messages and shows the configured destination. Type `y` and press Enter to apply, or press Enter to exit after the preview. Applying checks the source label again for current matches.

## Open from File Explorer on Windows

Install Node.js and run `npm ci` in the project folder. To create the configuration file in Command Prompt, run `copy .env.example .env`, then fill in the settings above. Double-click `Run Gmail Processor.bat` to preview the matches and destination. Press `Y` to apply or `N` to exit. Applying checks the source label again for current matches.
