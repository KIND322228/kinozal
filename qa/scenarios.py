from urllib.parse import urlsplit, parse_qs


def regressions(tab, base, create, check):
    query = '  «Внешние отмели»  1 сезон & + '
    rows = [dict(source="rutube", title=title, id=str(i)*32) for i, title in
            enumerate(["Трейлер", "Серия", "Серия", "Обзор", "Фильм", "Эпизод", "Клип", "Восьмой"])]
    for width in (320, 360, 414):
        page = tab(width, 720)
        requests = []
        response = {"results": rows}

        def search(route):
            params = parse_qs(urlsplit(route.request.url).query)
            if params.get("source") != ["rutube"]:
                return route.fulfill(json={"results": []})
            if params.get("mode") == ["channels"]:
                return route.fulfill(json={"results": [dict(rows[1], title="Каталог")]})
            requests.append(params)
            route.fulfill(status=502 if "error" in response else 200, json=response)

        page.route(base+"/search?*", search)
        page.click("#searchOpen")
        page.fill("#searchInput", query)
        page.press("#searchInput", "Enter")
        page.wait_for_selector("#searchResults .title")
        check(f"Raw search {width}", requests and requests[-1].get("q")==[query]
              and requests[-1].get("mode")==["direct"],requests)
        check(f"Ordered first seven {width}",page.locator("#searchResults .title:visible").all_text_contents()
              ==[r["title"] for r in rows[:7]])
        check(f"Mobile tabs fit {width}", page.evaluate("sources.scrollWidth<=sources.clientWidth && document.documentElement.scrollWidth<=innerWidth"))
        response = {"error":"Ошибка Rutube · HTTP 403"}
        page.click("#sources [data-id=rutube]")
        page.wait_for_selector('#searchResults p:text("HTTP 403")')
        anchor = page.locator("#searchResults a").first
        check("Access failure and site query", "HTTP 403" in page.inner_text("#searchResults")
              and parse_qs(urlsplit(anchor.get_attribute("href")).query).get("query")==[query]
              and not page.locator("#searchResults .title:visible").count())
        response = {"results":[]}
        page.press("#searchInput","Enter")
        page.wait_for_function("searchResults.innerText.includes('не нашёл')")
        check("Zero with website link",page.locator("#searchResults a:visible").count()==1)
        page.close()

    p = tab(320, 720)
    create(p)
    p.evaluate("""() => {
        const stream=new AudioContext().createMediaStreamDestination().stream;
        window.track=stream.getAudioTracks()[0];
        navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>window.grant=()=>resolve(stream));
    }""")
    p.click("#micBtn")
    p.wait_for_function("!!window.grant")
    p.evaluate("sock.disconnect(); grant()")
    p.wait_for_timeout(150)
    check("Late permission after disconnect",p.evaluate("!voiceOn && !requesting && track.readyState==='ended'"))
    p.close()
