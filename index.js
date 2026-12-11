'use strict';

require('dotenv').config({ quiet: true });
const { ImapFlow } = require('imapflow');

async function main() {
    const args = process.argv.slice(2);
    if (args.includes('--help')) {
        console.log('npm start previews matches. npm start -- --apply changes Gmail.');
        return;
    }
    if (args.length && (args.length !== 1 || args[0] !== '--apply')) {
        throw new Error('Usage: npm start -- [--apply]');
    }

    const apply = args.includes('--apply');
    const user = process.env.GMAIL_EMAIL?.trim();
    const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');
    const source = process.env.SOURCE_LABEL?.trim();
    const action = process.env.ACTION?.trim();
    const destination = process.env.DESTINATION_LABEL?.trim();

    if (!user || !pass || !source) {
        throw new Error('Set GMAIL_EMAIL, GMAIL_APP_PASSWORD and SOURCE_LABEL in .env.');
    }
    if (action !== 'move' && action !== 'trash') {
        throw new Error('Set ACTION to move or trash.');
    }
    if (action === 'move' && !destination) {
        throw new Error('Set DESTINATION_LABEL when ACTION=move.');
    }

    const client = new ImapFlow({
        host: 'imap.gmail.com',
        port: 993,
        secure: true,
        auth: { user, pass },
        logger: false
    });
    client.on('error', () => {
        console.error('Gmail IMAP connection error.');
        process.exitCode = 1;
    });

    try {
        await client.connect();
        const mailboxes = (await client.list()).filter(box => !box.flags.has('\\Noselect'));
        const sourceBox = mailboxes.find(box =>
            box.path === source || (box.path === 'INBOX' && source.toUpperCase() === 'INBOX')
        );
        if (!sourceBox) {
            throw new Error('Source label is missing or hidden from IMAP.');
        }

        const target = action === 'trash'
            ? mailboxes.find(box => box.specialUse === '\\Trash')
            : mailboxes.find(box => box.path === destination);
        if (!target) {
            throw new Error('Destination is missing or hidden from IMAP.');
        }
        if (sourceBox.path === target.path) {
            throw new Error('Source and destination must be different.');
        }
        if (action === 'move' && (
            (sourceBox.specialUse && sourceBox.path !== 'INBOX') ||
            target.specialUse || target.path === 'INBOX'
        )) {
            throw new Error('Move requires a custom destination label and a custom source label or INBOX.');
        }

        const lock = await client.getMailboxLock(sourceBox.path, { readOnly: !apply });
        try {
            const matches = [];
            if (client.mailbox.exists > 0) {
                for await (const { uid, envelope } of client.fetch('1:*', { envelope: true })) {
                    if (envelope?.subject?.includes('|')) {
                        matches.push(uid);
                        console.log(`UID ${uid}  ${JSON.stringify(envelope.subject)}`);
                    }
                }
            }

            if (!apply || !matches.length) {
                console.log(`${matches.length} matching message(s) for ${action} to ${JSON.stringify(target.path)}.`);
                if (!apply) console.log('Preview only. Use --apply to make changes.');
                return;
            }

            const labelOptions = { uid: true, useLabels: true };
            const fromInbox = sourceBox.path === 'INBOX';
            if (action === 'move' && fromInbox && !client.capabilities.has('MOVE')) {
                throw new Error('Gmail did not advertise IMAP MOVE. The inbox was left untouched.');
            }
            for (let start = 0; start < matches.length; start += 100) {
                const batch = matches.slice(start, start + 100);
                if (action === 'trash') {
                    // In Gmail, copying to the special Trash mailbox puts the message in Trash.
                    if (!await client.messageCopy(batch, target.path, { uid: true })) {
                        throw new Error('Gmail could not copy a batch to Trash.');
                    }
                } else if (fromInbox) {
                    if (!await client.messageMove(batch, target.path, { uid: true })) {
                        throw new Error('Gmail could not move a batch out of Inbox.');
                    }
                } else {
                    if (!await client.messageFlagsAdd(batch, [target.path], labelOptions)) {
                        throw new Error('Gmail could not add the destination label to a batch.');
                    }
                    if (!await client.messageFlagsRemove(batch, [sourceBox.path], labelOptions)) {
                        throw new Error('Gmail could not remove the source label. Re-running can finish the move.');
                    }
                }
            }
            console.log(`Processed ${matches.length} matching message(s) to ${JSON.stringify(target.path)}.`);
        } finally {
            lock.release();
        }
    } finally {
        if (client.usable) {
            await client.logout();
        } else {
            client.close();
        }
    }
}

main().catch(error => {
    console.error(error.authenticationFailed
        ? 'Gmail rejected the login. Check the email address and app password.'
        : error.message);
    process.exitCode = 1;
});
