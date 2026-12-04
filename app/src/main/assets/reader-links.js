(function installFootnotes() {
    if (document.ebookFootnotesReady || !window.EbookFootnotes) return;
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", installFootnotes, { once: true });
        return;
    }
    document.ebookFootnotesReady = true;

    // Split selector lists only at top-level commas (not inside :is(), attributes or strings).
    function selectors(list) {
        const parts = [];
        let start = 0, depth = 0, quote = "";
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (c === "\\") { i++; continue; }
            if (quote) { if (c === quote) quote = ""; continue; }
            if (c === "'" || c === '"') quote = c;
            else if (c === "(" || c === "[") depth++;
            else if (c === ")" || c === "]") depth--;
            else if (c === "," && !depth) { parts.push(list.slice(start, i)); start = i + 1; }
        }
        return parts.concat(list.slice(start));
    }

    const hints = new Map();
    const visited = new Set();
    function readSheet(sheet) {
        if (!sheet || sheet.disabled || visited.has(sheet) ||
            (sheet.media.mediaText && !matchMedia(sheet.media.mediaText).matches)) return;
        visited.add(sheet);
        let rules;
        try { rules = sheet.cssRules; } catch (_) { return; } // Origin-restricted sheet.
        readRules(rules);
    }
    function readRules(rules) {
        for (const rule of rules) {
            if (rule.type === CSSRule.IMPORT_RULE) {
                if (!rule.media.mediaText || matchMedia(rule.media.mediaText).matches) readSheet(rule.styleSheet);
            } else if (rule.type === CSSRule.MEDIA_RULE) {
                if (matchMedia(rule.conditionText).matches) readRules(rule.cssRules);
            } else if (rule.type === CSSRule.SUPPORTS_RULE) {
                if (CSS.supports(rule.conditionText)) readRules(rule.cssRules);
            } else if (rule.constructor.name === "CSSLayerBlockRule") {
                readRules(rule.cssRules);
            } else if (rule.type === CSSRule.STYLE_RULE) {
                const attr = /^attr\(\s*([-\w]+)(?:\s+(?:raw-string|string))?\s*\)$/i.exec(rule.style.content);
                if (!attr) continue;
                for (const selector of selectors(rule.selectorText)) {
                    // Only a hint revealed on the marker itself. Static counters and captions stay as authored.
                    const trigger = /:(?:hover|focus|focus-visible|focus-within)(?:::?(?:before|after))?$/i.exec(selector.trimEnd());
                    if (!trigger) continue;
                    const base = selector.slice(0, trigger.index);
                    const owner = !base.trim() || /[\s>+~]$/.test(base) ? base + "*" : base;
                    let elements;
                    try { elements = document.querySelectorAll(owner); } catch (_) { continue; }
                    for (const element of elements) {
                        const text = (element.getAttribute(attr[1]) || "").trim();
                        if (!text) continue;
                        // Conflicting declarations are left to the publisher's own presentation.
                        if (!hints.has(element)) hints.set(element, text);
                        else if (hints.get(element) !== text) hints.set(element, null);
                    }
                }
            }
        }
    }
    for (const sheet of document.styleSheets) readSheet(sheet);

    const interactive = 'a[href],button,input,select,textarea,summary,[contenteditable],[role="link"],[role="button"]';
    for (const [marker, text] of hints) {
        if (!text || !document.body.contains(marker) || marker.closest(interactive) || marker.querySelector(interactive)) continue;
        const hasLabel = marker.textContent.trim() || marker.childElementCount;
        if (hasLabel && !getComputedStyle(marker).display.startsWith("inline")) continue;
        const button = document.createElementNS("http://www.w3.org/1999/xhtml", "button");
        button.type = "button";
        button.className = "ebook-inline-footnote";
        if (marker.id) button.id = marker.id;
        if (hasLabel) {
            while (marker.firstChild) button.appendChild(marker.firstChild);
        } else button.textContent = "注";
        button.addEventListener("click", event => {
            event.stopPropagation();
            window.EbookFootnotes.showNote(text);
        });
        marker.parentNode.replaceChild(button, marker);
    }

    // Readium 3.4 checks for the literal epub:type="noteref" in the rendered anchor.
    for (const link of document.querySelectorAll('a[role~="doc-noteref"], a[*|type~="noteref"], a[epub\\:type~="noteref"]')) {
        if (link.getAttribute("epub:type") === "noteref") continue;
        const type = link.getAttributeNS("http://www.idpf.org/2007/ops", "type") || link.getAttribute("epub:type") || "";
        const roles = (link.getAttribute("role") || "").split(/\s+/);
        if (type.split(/\s+/).includes("noteref") || roles.includes("doc-noteref")) {
            link.setAttribute("epub:type", "noteref");
        }
    }
    // Readium paginates by HTML id. Make legacy named anchors addressable in the rendered DOM.
    for (const anchor of document.querySelectorAll("a[name]")) {
        const name = anchor.getAttribute("name");
        if (!name || document.getElementById(name)) continue;
        if (!anchor.id) anchor.id = name;
        else {
            const alias = document.createElementNS("http://www.w3.org/1999/xhtml", "span");
            alias.id = name;
            anchor.prepend(alias);
        }
    }

    function progression() {
        const root = document.scrollingElement;
        const style = document.documentElement.style;
        const scroll = ["--USER__view", "--USER__scroll"].some(key => style.getPropertyValue(key).trim() === "readium-scroll-on");
        const vertical = getComputedStyle(document.documentElement).writingMode.startsWith("vertical");
        return scroll && !vertical ? scrollY / root.scrollHeight : Math.abs(scrollX) / root.scrollWidth;
    }

    function noteBody(target) {
        for (let el = target; el; el = el.parentElement) {
            const type = el.getAttributeNS("http://www.idpf.org/2007/ops", "type") || el.getAttribute("epub:type") || "";
            if (/(?:^|\s)(?:footnote|endnote)(?:\s|$)/.test(type) ||
                /(?:^|\s)doc-(?:footnote|endnote)(?:\s|$)/.test(el.getAttribute("role") || "")) return el;
        }
        return null;
    }

    // Handle a local jump in the very document that received it, before a browser hash-scroll.
    document.body.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element && event.target.closest("a");
        if (!link || link.hasAttribute("download") || (link.getAttribute("target") || "_self").toLowerCase() !== "_self") return;
        const href = link.getAttribute("href") ?? link.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (href == null) return;
        let url;
        try { url = new URL(href, link.baseURI); } catch (_) { return; }
        if (url.href.split("#", 1)[0] !== location.href.split("#", 1)[0]) {
            if (url.origin === location.origin) window.EbookFootnotes.documentLink(progression(), false);
            return;
        }
        if (!url.href.includes("#")) return;
        let id;
        try { id = decodeURIComponent(url.hash.slice(1)); } catch (_) { return; }
        const target = document.getElementById(id);
        const note = noteBody(target) || (link.getAttribute("epub:type") === "noteref" && target);
        if (note && note.textContent.trim()) {
            event.preventDefault();
            window.EbookFootnotes.showNoteHtml(note.innerHTML);
            return;
        }
        const origin = progression();
        if (target) {
            if (!readium.scrollToId(target.id)) return;
        } else if (!id || id.toLowerCase() === "top") readium.scrollToStart();
        else return;
        event.preventDefault();
        window.EbookFootnotes.documentLink(origin, true);
    });
    document.addEventListener("contextmenu", event => {
        if (!(event.target instanceof Element)) return;
        const marker = event.target.closest("a[href], button.ebook-inline-footnote");
        if (!marker || (marker.localName === "a" && marker.getAttribute("epub:type") !== "noteref")) return;
        event.preventDefault();
        const selection = window.getSelection();
        if (selection) selection.removeAllRanges();
        marker.click();
    }, true);
})();
