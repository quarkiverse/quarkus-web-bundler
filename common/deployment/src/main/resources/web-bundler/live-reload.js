console.log("web-bundler live-reload is enabled");

// Firefox calls onerror when navigating causing weird reload issues
// When the page is unloaded, we stop acting on events
let pageClosed = false;
window.addEventListener('beforeunload', () => { pageClosed = true; });

const OVERLAY_ID = 'web-bundler-error-overlay';
const ANSI_COLORS = {
    '30': '#6b7280', '31': '#f87171', '32': '#4ade80', '33': '#facc15',
    '34': '#60a5fa', '35': '#c084fc', '36': '#22d3ee', '37': '#f3f4f6',
    '90': '#9ca3af', '97': '#ffffff'
};

function appendAnsiText(container, text) {
    const ansiRegex = /\u001b\[([0-9;]*)m/g;
    let lastIndex = 0, style = {}, match;
    const appendPart = (content) => {
        if (!content) return;
        if (!style.color && !style.bold && !style.underline) {
            container.appendChild(document.createTextNode(content));
            return;
        }
        const span = document.createElement('span');
        span.textContent = content;
        if (style.color) span.style.color = style.color;
        if (style.bold) span.style.fontWeight = 'bold';
        if (style.underline) span.style.textDecoration = 'underline';
        container.appendChild(span);
    };
    while ((match = ansiRegex.exec(text)) !== null) {
        appendPart(text.slice(lastIndex, match.index));
        for (const code of match[1].split(';')) {
            if (code === '' || code === '0') style = {};
            else if (code === '1') style = { ...style, bold: true };
            else if (code === '4') style = { ...style, underline: true };
            else if (ANSI_COLORS[code]) style = { ...style, color: ANSI_COLORS[code] };
        }
        lastIndex = ansiRegex.lastIndex;
    }
    appendPart(text.slice(lastIndex));
}

function dismissErrorOverlay() {
    document.getElementById(OVERLAY_ID)?.remove();
}

function showErrorOverlay(errors) {
    dismissErrorOverlay();
    const host = document.createElement('div');
    host.id = OVERLAY_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
        :host { position: fixed; inset: 0; z-index: 2147483647; background: rgba(15, 23, 42, 0.85);
            backdrop-filter: blur(4px); display: flex; align-items: flex-start; justify-content: center;
            padding: 32px 16px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
        .card { width: 100%; max-width: 900px; background: #1e293b; color: #f8fafc; border: 1px solid #ef4444;
            border-top: 4px solid #ef4444; border-radius: 8px; box-shadow: 0 20px 50px rgba(0,0,0,0.5); overflow: hidden; }
        .header { display: flex; align-items: center; justify-content: space-between;
            padding: 14px 20px; background: #0f172a; border-bottom: 1px solid #334155; }
        .title { font-size: 14px; font-weight: 700; color: #f87171; }
        .close { background: transparent; border: 1px solid #475569; color: #cbd5e1;
            border-radius: 4px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
        .close:hover { background: #334155; color: #fff; }
        .body { padding: 20px; margin: 0; font-size: 13px; line-height: 1.5; white-space: pre-wrap; word-break: break-word; overflow-x: auto; }
    `;
    const card = document.createElement('div');
    card.className = 'card';
    const header = document.createElement('div');
    header.className = 'header';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = `Web Bundling Error (${errors.length})`;
    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.textContent = 'Dismiss';
    closeBtn.addEventListener('click', dismissErrorOverlay);
    header.append(title, closeBtn);
    const pre = document.createElement('pre');
    pre.className = 'body';
    appendAnsiText(pre, errors.length ? errors.join('\n\n') : 'Web bundling failed. Check server logs for details.');
    card.append(header, pre);
    shadow.append(style, card);
    (document.body || document.documentElement).appendChild(host);
}

function connectToChanges() {
    console.debug("connecting to web-bundler live-reload");
    const eventSource = new EventSource(process.env.LIVE_RELOAD_PATH);
    eventSource.onopen = () => {
        console.debug("connected to web-bundler live-reload");
    };
    eventSource.addEventListener('bundling-error', e => {
        if (pageClosed) {
            return;
        }
        let errors = [];
        if (e.data) {
            try {
                const parsed = JSON.parse(e.data);
                errors = Array.isArray(parsed.errors) ? parsed.errors : [];
            } catch (err) {
                errors = [e.data];
            }
        }
        showErrorOverlay(errors);
    });
    eventSource.addEventListener('bundling-ok', () => {
        dismissErrorOverlay();
    });
    eventSource.addEventListener('change', e => {
        if (!e.data || pageClosed) {
            return;
        }
        if (document.getElementById(OVERLAY_ID)) {
            dismissErrorOverlay();
            location.reload();
            return;
        }
        const {added, removed, updated} = JSON.parse(e.data);
        const updatedCss = updated.filter(p => p.endsWith(".css")).length;
        if (!added.length && !removed.length && updated.length > 0 && updatedCss === updated.length) {
            for (const link of document.getElementsByTagName("link")) {
                const url = new URL(link.href);
                for (const css of updated)
                    if (url.host === location.host && url.pathname === css) {
                        console.log("Live-reload: " + css);
                        const next = link.cloneNode();
                        next.href = css + '?' + Math.random().toString(36).slice(2);
                        next.onload = () => link.remove();
                        next.onerror = (e) => {
                            next.remove();
                            console.error(e);
                        };
                        link.parentNode.insertBefore(next, link.nextSibling);g
                        return;
                    }
            }
        }
        location.reload();
    });

    eventSource.onerror = (e) => {
        if (pageClosed) {
           return;
        }
        console.debug("web-bundler live-reload connection lost");
        location.reload();
    };
}

fetch(process.env.LIVE_RELOAD_PATH)
    .then(response => {
        if (response.status === 429) {
            return Promise.reject(new Error("There are too many live-reload open connections."));
        }
        return response;
    })
    .then(connectToChanges)
    .catch(error => {
        console.error('Error:', error.message);
    });
