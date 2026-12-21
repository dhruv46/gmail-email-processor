'use strict';

require('dotenv').config({ quiet: true });
const { ImapFlow } = require('imapflow');
const DAY_MS = 24 * 60 * 60 * 1000;
// ASCII pipe, fullwidth pipe, broken bar, mathematical divides, and box-drawing vertical.
const PIPE_SEPARATOR = /[|\uFF5C\u00A6\u2223\u2502]/u;
const EARLIEST_SEARCH_DATE = Date.parse('0001-01-01T00:00:00Z');
const dateTime = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short'
});
const calendarDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

async function main() {
    const args = process.argv.slice(2);
    const inspectArg = args.findIndex(arg => arg === '--inspect');
    const inspect = inspectArg === -1 ? undefined : args.splice(inspectArg, 2)[1]?.trim();
    if (args.includes('--help')) {
        console.log('Usage: npm start -- [--apply] [--debug] or npm start -- --inspect SUBJECT_FRAGMENT');
        console.log('Preview by default. Use --apply to change Gmail and --debug to show skipped messages.');
        return;
    }
    if (args.some(arg => arg !== '--apply' && arg !== '--debug')) {
        throw new Error('Usage: npm start -- [--apply] [--debug]');
    }

    const apply = args.includes('--apply');
    if (inspectArg !== -1 && (!inspect || inspect.startsWith('--') || apply)) {
        throw new Error('Use --inspect SUBJECT_FRAGMENT for a read-only lookup.');
    }
    const debug = args.includes('--debug');
    const user = process.env.GMAIL_EMAIL?.trim();
    const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '');
    const source = process.env.SOURCE_LABEL?.trim();
    const action = process.env.ACTION?.trim();
    const destination = process.env.DESTINATION_LABEL?.trim();
    const lookbackDays = Number(process.env.LOOKBACK_DAYS?.trim() || '30');
    const lookbackMs = lookbackDays * DAY_MS;

    if (!Number.isSafeInteger(lookbackDays) || lookbackDays < 1 || lookbackMs > 8.64e15) {
        throw new Error('Set LOOKBACK_DAYS to a positive whole number within the supported date range.');
    }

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
            const today = new Date(Date.now());
            today.setHours(0, 0, 0, 0);
            const firstDay = new Date(today);
            firstDay.setDate(firstDay.getDate() - (lookbackDays - 1));
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);
            const cutoff = firstDay.getTime();
            const todayStart = today.getTime();
            const todayEnd = tomorrow.getTime();
            const visible = client.mailbox.exists;
            const skipped = new Map();
            const matches = [];
            let scanned = 0;
            let scannedToday = 0;
            let matchedToday = 0;
            console.log(`Source ${JSON.stringify(sourceBox.path)} has ${visible} IMAP-visible message(s).`);
            console.log(`System timezone: ${dateTime.resolvedOptions().timeZone}.`);
            console.log(`Date window (local dates from Gmail internal date) ${calendarDate.format(firstDay)} through ${calendarDate.format(today)}, inclusive.`);

            if (visible > 0) {
                // IMAP SINCE compares calendar dates. Include a day for timezone offsets,
                // then check each candidate against the local calendar boundaries.
                const since = new Date(Math.max(cutoff - DAY_MS, EARLIEST_SEARCH_DATE));
                const uids = await client.search({ since }, { uid: true });
                if (!Array.isArray(uids)) {
                    throw new Error('Gmail could not search the source label by date.');
                }
                console.log(`Gmail returned ${uids.length} candidate message(s) for the date search.`);
                const query = { envelope: true, internalDate: true };
                if (inspect) {
                    const found = await client.search({ subject: inspect }, { uid: true });
                    if (!Array.isArray(found)) {
                        throw new Error('Gmail could not search the source label by subject.');
                    }
                    console.log(`Subject lookup returned ${found.length} message(s) in ${JSON.stringify(sourceBox.path)}.`);
                    const dateCandidates = new Set(uids);
                    if (found.length) {
                        for await (const { uid, internalDate, envelope } of client.fetch(found, query, { uid: true })) {
                            const timestamp = internalDate ? new Date(internalDate).getTime() : NaN;
                            const date = Number.isFinite(timestamp) ? dateTime.format(timestamp) : 'unknown date';
                            const inWindow = timestamp >= cutoff && timestamp < todayEnd;
                            const hasPipe = PIPE_SEPARATOR.test(envelope?.subject ?? '');
                            console.log(`UID ${uid}  Gmail date: ${date}  Date search: ${dateCandidates.has(uid) ? 'included' : 'excluded'}  Local window: ${inWindow ? 'inside' : 'outside'}  Pipe match: ${hasPipe ? 'yes' : 'no'}  ${JSON.stringify(envelope?.subject ?? '')}`);
                        }
                    }
                    return;
                }
                const candidates = uids.length ? client.fetch(uids, query, { uid: true }) : [];
                for await (const { uid, envelope, internalDate } of candidates) {
                    scanned++;
                    const timestamp = internalDate ? new Date(internalDate).getTime() : NaN;
                    const subject = envelope?.subject;
                    const receivedToday = timestamp >= todayStart && timestamp < todayEnd;
                    if (receivedToday) scannedToday++;
                    let reason;
                    if (!Number.isFinite(timestamp)) {
                        reason = 'missing or invalid internal date';
                    } else if (timestamp < cutoff || timestamp >= todayEnd) {
                        reason = `outside the last ${lookbackDays} day(s)`;
                    } else if (!subject) {
                        reason = 'missing subject';
                    } else if (!PIPE_SEPARATOR.test(subject)) {
                        reason = 'subject has no supported pipe separator';
                    }

                    if (reason) {
                        skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
                        if (debug) {
                            const date = Number.isFinite(timestamp) ? dateTime.format(timestamp) : 'unknown date';
                            const sent = envelope?.date ? new Date(envelope.date).getTime() : NaN;
                            const sentDate = Number.isFinite(sent) ? dateTime.format(sent) : 'unknown date';
                            console.log(`Skipped UID ${uid}  Gmail date: ${date}  Header date: ${sentDate}  ${reason}  ${JSON.stringify(subject ?? '')}`);
                        }
                    } else {
                        matches.push(uid);
                        if (receivedToday) matchedToday++;
                        console.log(`UID ${uid}  ${dateTime.format(timestamp)}  ${JSON.stringify(subject)}`);
                    }
                }
                if (scanned < uids.length) {
                    console.log(`Gmail returned details for ${scanned} of ${uids.length} candidate message(s).`);
                }
            }
            console.log(`Scanned ${scanned} message(s), matched ${matches.length}, skipped ${scanned - matches.length}.`);
            console.log(`Today by Gmail internal date: scanned ${scannedToday}, matched ${matchedToday}, skipped ${scannedToday - matchedToday}.`);
            for (const [reason, count] of skipped) {
                console.log(`  ${count}  ${reason}`);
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
