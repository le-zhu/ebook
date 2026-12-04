package com.example

import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit.SECONDS
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class FootnoteDocumentTest {
    @Test fun cssHintUsesTheDeclaredAttributeAndLeavesPlainLinksAndCountersAlone() {
        val result = evaluate("""
            <style>.hint:hover::after { content: attr(data-definition) }
            .counter::before { content: attr(data-num) }</style>
            <i class="hint" data-definition="原书提示"></i>
            <a class="hint" data-definition="链接" href="#dest">*</a>
            <span class="counter" id="dest" data-num="1"></span>
        """, """
            window.EbookFootnotes = {showNote: text => window.note = text};
            document.querySelector("button").click();
            [window.note, document.querySelector("a").getAttribute("href"), document.querySelector("#dest").localName]
        """)
        assertEquals("""["原书提示","#dest","span"]""", result)
    }

    @Test fun sameDocumentLinksReachTheReaderBeforeTheBrowserScrolls() {
        val result = evaluate("""
            <a id="ref" href="./chapter.xhtml#%E6%B3%A8"><sup>[1]</sup></a>
            <a name="注" href="#ref">[1]</a>
            <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
                <a xlink:href="#ref"><text id="svgLink">链接</text></a>
            </svg>
            <a id="other" href="next.xhtml#ref">下一章</a>
        """, """
            const ids = [];
            window.readium = {scrollToId: id => { ids.push(id); return true }};
            window.EbookFootnotes.documentLink = () => {};
            const prevented = [];
            window.addEventListener("click", e => { prevented.push(e.defaultPrevented); e.preventDefault(); });
            document.querySelector("sup").click();
            document.getElementById("注").click();
            document.getElementById("svgLink").dispatchEvent(new MouseEvent("click", {bubbles:true, cancelable:true}));
            document.getElementById("other").click();
            [ids, prevented]
        """)
        assertEquals("""[["注","ref","ref"],[true,true,true,false]]""", result)
    }

    private fun evaluate(html: String, test: String): String {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val script = context.assets.open("reader-links.js").bufferedReader().use { it.readText() }
        val loaded = CompletableFuture<Unit>()
        val result = CompletableFuture<String>()
        lateinit var web: WebView
        instrumentation.runOnMainSync {
            web = WebView(context)
            web.settings.javaScriptEnabled = true
            web.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) { loaded.complete(Unit) }
            }
            web.loadDataWithBaseURL("https://reader.test/chapter.xhtml", html, "text/html", "UTF-8", null)
        }
        try {
            loaded.get(10, SECONDS)
            instrumentation.runOnMainSync {
                web.evaluateJavascript("window.EbookFootnotes = {};\n$script\n$test") { result.complete(it) }
            }
            return result.get(10, SECONDS)
        } finally { instrumentation.runOnMainSync { web.destroy() } }
    }
}
