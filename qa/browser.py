"""Read-only regression checks for Kadr. Use with a clean local checkout and Python Playwright."""

import os
import shutil
import socket
import statistics
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright

root = Path(
    sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
).resolve()


@contextmanager
def local():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    with tempfile.TemporaryDirectory() as td:
        for f in ["server.js", "progress.js", "api-anything.js", "websites.js", "websites.json", "rutube.js", "rutube-cache.json", "rutube-channels.json", "youtube.js", "package.json"]:
            shutil.copyfile(root / f, Path(td) / f)
        (Path(td) / "node_modules").symlink_to(
            root / "node_modules", target_is_directory=True
        )
        shutil.copytree(root / "public", Path(td) / "public")
        clip = Path(td) / "public" / "sample.webm"
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=s=192x108:r=8",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                "-c:a", "libopus",
                "-t",
                "40",
                "-c:v",
                "libvpx",
                "-b:v",
                "64k",
                str(clip),
            ],
            check=True,
        )
        srv = subprocess.Popen(
            ["node", "server.js"],
            cwd=td,
            env={"PATH": os.environ["PATH"], "ALLOW_GUEST": "1", "PORT": str(port)},
            stdout=subprocess.DEVNULL,
        )
        try:
            for _ in range(60):
                if srv.poll() is not None:
                    raise RuntimeError("npm ci required")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.15):
                        break
                except OSError:
                    time.sleep(0.1)
            yield "http://127.0.0.1:" + str(port)
        finally:
            srv.terminate()
            srv.wait(timeout=5)


issues = []


def check(name, good, detail=""):
    print("PASS" if good else "FAIL", name, detail, flush=True)
    if not good:
        issues.append(name)


def ready(p):
    p.wait_for_function('document.querySelector("video")?.duration>0')


def create(p):
    p.click("#openCreate")
    p.fill("#url", base + "/sample.webm")
    p.press("#url", "Enter")
    ready(p)
    return p.inner_text("#roomCode").split()[-1]


def leave(p):
    p.click("#leave")
    p.wait_for_selector("#home")


def media(p):
    return p.evaluate("[st.pos,vid.currentTime,vid.paused]")


def search_stub(r):
    if "/tmdb/seasons" in r.request.url:
        if "id=125" in r.request.url:
            return r.fulfill(json={"seasons": [{"number": 2, "episodes": 4}]})
        return r.fulfill(status=503, json={"seasons": []})
    value = {
        "source": "tmdb",
        "id": 123,
        "type": "tv",
        "title": "Тестовый сериал",
        "year": "2020",
    }
    if "seriescase" in r.request.url:
        value.update(id=125)
    if "moviecase" in r.request.url:
        value.update(type="movie", title="Вечер", id=124)
    r.fulfill(json={"results": [value] if "source=tmdb" in r.request.url else []})


with local() as base, sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or None,
        args=["--autoplay-policy=no-user-gesture-required"],
    )
    errors = []

    def tab(w, h):
        p = b.new_page(
            viewport={"width": w, "height": h}, is_mobile=True, has_touch=True,
            user_agent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
        )
        p.set_default_timeout(5000)
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("dialog", lambda d: d.accept())
        p.route("https://**", lambda r: r.abort())
        p.route(base + "/search?*", search_stub)
        p.route(base + "/tmdb/seasons?*", search_stub)
        p.goto(base)
        p.wait_for_selector("#offline", state="hidden")
        p.wait_for_timeout(400)
        return p

    from scenarios import regressions
    regressions(tab, base, create, check)
    if os.getenv("FOCUSED"): sys.exit(bool(issues))
    a = tab(390, 844)
    print("Chromium", b.version)
    res = a.evaluate(
        """[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].filter(e=>e.name.startsWith(location.origin)&&!e.name.includes('?')&&!e.name.endsWith('/config')).map(e=>[new URL(e.name).pathname,e.encodedBodySize,e.decodedBodySize])"""
    )
    print("Local assets (compressed, decoded)", res, "SUM", sum(v[1] for v in res))
    check("Mobile resources under 500 KiB", 0 < sum(v[1] for v in res) < 500 * 1024)
    check("One poster sheet loaded", len([x for x in res if "films." in x[0]]) == 1)
    def evening_titles():
        return a.locator(".reel b").all_text_contents()
    first = evening_titles()
    a.click("#refreshFilms")
    second = evening_titles()
    check("Six new films", len(set(second)) == 6 and set(first).isdisjoint(second))
    check("Search suggestions updated", second == a.locator("#quick b").all_text_contents())
    a.click("#tone")
    a.reload()
    a.wait_for_selector("#offline", state="hidden")
    check(
        "Theme saved", a.evaluate("document.documentElement.classList.contains('dark')")
    )
    check("Evening picks persist", evening_titles() == second)
    a.click("#tone")
    a.click("#wlOpen")
    a.click("#addToggle")
    a.fill("#wlUrl", base + "/sample.webm")
    a.fill("#wlTitle", "Экран")
    a.click("#wlAddBtn")
    a.wait_for_selector(".wi")
    a.click("#wlClose")
    r = create(a)
    c = tab(320, 640)
    c.click("#openJoin")
    c.fill("#code", r)
    c.click("#joinBtn")
    ready(c)
    check("Same room", c.inner_text("#roomCode").endswith(r))
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    c.wait_for_function("vid.currentTime>.4")
    c.wait_for_function("vid.webkitAudioDecodedByteCount>0")
    c.evaluate("vid.muted=true")
    c.click("#remote")
    c.click("#sound25")
    c.click("#restore25")
    check("Guest restores decoded audio locally",c.evaluate("!vid.muted && vid.volume>0 && !vid.paused") and a.evaluate("!vid.paused"))
    c.click("#talk")
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    c.wait_for_function("vid.paused")
    a.evaluate("vid.currentTime += 10")
    a.wait_for_timeout(350)
    print("after jump", media(a), media(c))
    c.wait_for_function("vid.currentTime>10")
    check(
        "Two-player play/pause/+10",
        abs(media(c)[1] - media(a)[1]) < 0.2,
        [media(a), media(c)],
    )
    a.fill("#msg", "Привет")
    a.press("#msg", "Enter")
    c.wait_for_selector("#chat p")
    check("Message delivered", "Привет" in c.inner_text("#chat"))
    rect = a.locator("#tlTrack").bounding_box()
    a.mouse.click(rect["x"] + rect["width"] * (media(a)[0] + 1.2) / 40, rect["y"] + 12)
    a.wait_for_timeout(650)
    check(
        "Paused short seek matches player",
        abs(media(a)[0] - media(a)[1]) < 0.2,
        [media(a), media(c)],
    )
    a.click("#fsBtn")
    a.wait_for_timeout(150)
    check(
        "Visible playback controls in fullscreen",
        a.locator("#tPlay,#tFwd,#tBack,#tport").count()==0 and a.evaluate("vid.controls"),
        a.evaluate(
            "Array.from(document.querySelectorAll('button')).filter(b=>b.offsetWidth).map(b=>b.id)"
        ),
    )
    target = media(a)[0] + 10
    a.evaluate("vid.currentTime += 10")
    # Each client receives the room event and decodes the target frame independently.
    for participant in (a, c):
        participant.wait_for_function(
            """t => !vid.seeking && vid.paused &&
               Math.abs(st.pos-t)<0.2 && Math.abs(vid.currentTime-t)<0.2""",
            arg=target,
            timeout=2000,
        )
    positions = [media(a), media(c)]
    check(
        "Fullscreen seek reaches the other viewer",
        abs(positions[0][1] - positions[1][1]) < 0.2,
        positions,
    )
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    c.wait_for_function("!vid.paused")
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    c.wait_for_function("vid.paused")
    a.click("#fsControls")
    a.wait_for_selector("#tl", state="visible")
    a.click("#fsControls")
    check("Fullscreen controls toggle", not a.is_visible("#tl"))
    a.click("#fsChat")
    check("Fullscreen chat visible", a.is_visible("#send"))
    for w, h in [(390, 844), (844, 390)]:
        a.set_viewport_size({"width": w, "height": h})
        a.wait_for_timeout(120)
        player = a.locator("#left").bounding_box()
        side = a.locator("#side").bounding_box()
        check(
            f"Chat outside the video {w}x{h}",
            player["x"] + player["width"] <= side["x"] + 1
            or player["y"] + player["height"] <= side["y"] + 1,
        )
    a.click("#fsExit")
    for w, h in [
        (320, 640),
        (360, 760),
        (390, 844),
        (412, 915),
        (768, 1024),
        (844, 390),
        (1280, 720),
        (390, 350),
    ]:
        a.set_viewport_size({"width": w, "height": h})
        a.wait_for_timeout(150)
        bounds = a.evaluate("""() => {
            const size=id=>[$(id).clientWidth,$(id).clientHeight];
            return [size("left"),size("chat"),Math.round($("msg").getBoundingClientRect().bottom),document.body.scrollWidth]
        }""")
        check(
            f"Layout {w}x{h}",
            bounds[-1] <= w and bounds[-2] <= h and bounds[0][0] > w * 0.4,
            bounds,
        )
    a.set_viewport_size({"width": 390, "height": 844})
    a.fill("#msg", "Черновик первого зала")
    leave(a)
    c.wait_for_selector("#mode")
    check("Host transferred", c.is_visible("#mode"))
    r2 = create(a)
    check(
        "Chat draft cleared in another room",
        not a.input_value("#msg"),
        a.input_value("#msg"),
    )
    a.fill("#msg", "")
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    a.wait_for_function("vid.currentTime>.3")
    c.click("#remote")
    c.click("#wlBtn")
    c.click("#wlRand")
    c.wait_for_selector("#wlPick")
    a.wait_for_timeout(350)
    check(
        "Random pick only shown to intended viewers",
        not a.is_visible("#wlPick"),
        [r != r2, a.is_visible("#wl"), media(a)],
    )
    if a.is_visible("#wl"):
        a.click("#wlClose")
    c.click("#wlClose")
    a.evaluate("vid.paused ? vid.play() : vid.pause()")
    a.wait_for_function("vid.paused")
    leave(a)
    a.wait_for_selector("#recentOpen")
    a.click("#recentOpen")
    ready(a)
    check("Continue after leave", r2 in a.inner_text("#roomCode"))
    leave(a)
    a.click("#searchOpen")
    a.click("[data-id=tmdb]")
    a.fill("#searchInput", "Тестовый сериал")
    a.press("#searchInput", "Enter")
    a.click(".sitem .title")
    a.wait_for_selector("#seasonList button")
    check(
        "TMDB HTTP error distinguished from empty",
        "не найдены" not in a.inner_text("#seasonList"),
        a.inner_text("#seasonList").strip(),
    )
    a.click("#seasonList button")
    a.locator("#seasonList button.sec").last.click()
    a.click("#go26")
    a.wait_for_selector("#player iframe")
    link = a.locator("#player iframe").get_attribute("src")
    check("TV fallback never opens movie ID", "/movie/" not in link, link)
    leave(a)
    a.click("#searchOpen")
    a.fill("#searchInput", "seriescase")
    a.press("#searchInput", "Enter")
    a.click(".sitem .title")
    a.click("#seasonList button")
    a.locator("#seasonList button").nth(3).click()
    a.locator("#seasonList button.sec").last.click()
    a.click("#go26")
    a.wait_for_selector("#player iframe")
    link = a.locator("#player iframe").get_attribute("src")
    check("TV series with valid season data", link.endswith("/tv/125/2/3"), link)
    leave(a)
    a.click("#searchOpen")
    a.fill("#searchInput", "moviecase")
    a.press("#searchInput", "Enter")
    a.wait_for_selector(".sitem")
    a.click(".sitem .ib")
    a.wait_for_function("wlData.length===2")
    a.click("#searchClose")
    a.click("#wlOpen")
    a.locator(".wi .wr button:first-child").last.click()
    a.wait_for_selector("#seasonTitle")
    check(
        "TMDB saved year retained",
        "2020" in a.inner_text("#seasonTitle"),
        a.inner_text("#seasonTitle"),
    )
    a.click("#searchClose")
    calls = []
    a.on(
        "request",
        lambda r: (
            calls.append(r.url)
            if "/search?" in r.url and "afterclose" in r.url
            else None
        ),
    )
    a.click("#searchOpen")
    a.fill("#searchInput", "afterclose")
    a.click("#searchClose")
    a.wait_for_timeout(800)
    check("Scheduled search cancelled on close", not calls, len(calls))
    a.evaluate("""() => {window.testwl = count => {
      wlData=Array.from({length:count},(_,i)=>({id:i,title:'Серия '+i,url:'https://example.org/'+i,by:'Тест',rate:{1:4,2:3},watched:false}));
      const start=performance.now();wlRender();const end=performance.now();
      return [end-start,document.querySelectorAll('#wlList *').length,$('wl').offsetWidth];
    }}""")
    for count in (0, 20, 200):
        times = [a.evaluate("testwl", count) for i in range(9)]
        print(
            "Hidden watchlist",
            count,
            "nodes",
            times[-1][1],
            "width",
            times[-1][2],
            "median ms",
            round(statistics.median(t[0] for t in times), 2),
        )
    check("Hidden list creates no card nodes", a.locator("#wlList *").count() == 0)
    a.click("#wlOpen")
    check("Initial page of 200 films", a.locator(".wi").count() == 20)
    a.click("#wlMore")
    check("Second page of 200 films", a.locator(".wi").count() == 40)
    a.fill("#wlFilter", "Серия 192")
    check("Filter covers all pages", a.locator(".wi").count() == 1)
    a.fill("#wlFilter", "")
    a.evaluate("""() => {
        window.originalCard=$('wlList').children[1];
        wlData[0].rate[2]=5;
        wlRender();
    }""")
    check(
        "Other cards are reused", a.evaluate("originalCard===$('wlList').children[1]")
    )
    a.click("#wlClose")
    # Simulate the app losing the local transport while the user is typing.
    a.click("#homeBtn")
    a.wait_for_timeout(300)
    a.fill("#msg", "После обрыва")
    a.evaluate("() => {sock.disconnect()}")
    a.wait_for_selector("#offline")
    a.click("#sendBtn")
    kept = bool(a.input_value("#msg"))
    a.evaluate("() => {sock.connect()}")
    a.wait_for_selector("#offline", state="hidden")
    a.wait_for_function("!!room && room.members.some(u=>u.id===me)")
    a.wait_for_timeout(550)
    check(
        "Unsent message kept or delivered after reconnect",
        kept or "После обрыва" in a.inner_text("#chat"),
        [kept, a.inner_text("#chat")],
    )
    if kept:
        a.click("#sendBtn")
        a.wait_for_selector("#chat .me")
        check("Send after reconnect", "После обрыва" in a.inner_text("#chat"))
    leave(a)
    create(a)
    a.evaluate("""() => {window.stopped=false;
      navigator.mediaDevices.getUserMedia=()=>new Promise(r=>window.resolveMic=()=>r({getTracks:()=>[{stop:()=>window.stopped=true}]}))}""")
    a.click("#micBtn")
    a.wait_for_function("!!window.resolveMic")
    leave(a)
    a.evaluate("resolveMic()")
    a.wait_for_timeout(200)
    check("Late microphone grant released after exit", a.evaluate("window.stopped"))
    create(a)
    a.evaluate("window.stopped=false")
    a.click("#micBtn")
    a.wait_for_function("requesting")
    leave(a)
    a.wait_for_timeout(10500)
    a.evaluate("resolveMic()")
    a.wait_for_timeout(250)
    check(
        "Microphone grant released after exit and timeout", a.evaluate("window.stopped")
    )
    # Local fixtures keep the catalogue, audio ranking and series checks independent of API keys.
    demo = tab(360, 760)
    series = dict(source="tmdb",id=125,type="tv",title="Отмели",genres=[18],genre="★ 8.1")
    def catalog_fixture(route):
        if "id=" in route.request.url:
            return route.fulfill(json=dict(series,cast=["Актёр"],related=[series],genres=["Драма"]))
        route.fulfill(json={"items":[series,dict(series,id=126,title="Комедия",genres=[35])]})
    def videos_fixture(route):
        ep = 2 if "+2+" in route.request.url else 1
        video = dict(source="rutube",id=str(ep)*32,title="Отмели Дубляж 1080p",duration=1800,tag=True,label=f"1 сезон · {ep} серия")
        route.fulfill(json={"results":[dict(video,title="Отмели Трейлер",id="b"*32),dict(video,title="Отмели Закадровый",id="a"*32,score=20),video]})
    demo.route(base+"/config",lambda r:r.fulfill(json={"tmdb":True,"youtube":False}))
    demo.route(base+"/catalogue?*",catalog_fixture)
    demo.route(base+"/tmdb/seasons?*",lambda r:r.fulfill(json={"seasons":[{"number":1,"episodes":2}]}))
    demo.route(base+"/search?*",videos_fixture)
    demo.reload()
    demo.wait_for_selector("#moreShelves .movieRow")
    demo.click('[data-page=profile]')
    demo.select_option("#audio25","Дубляж")
    demo.click('[data-page=catalog]')
    demo.click('#catTabs button:text("Сериалы")')
    demo.click('#genres25 button:text("Драма")')
    check("Genre filter", demo.locator("#catGrid button").count()==1)
    demo.click("#catGrid button")
    demo.wait_for_selector("#detail25 small")
    check("Series details","Актёр" in demo.inner_text("#detail25"))
    demo.click("#seasonList button")
    demo.click('#seasonList button:text-is("1")')
    demo.wait_for_selector("#seasonList .title")
    rows=demo.locator("#seasonList .title").all_text_contents()
    check("Dub preference and clip filtering",len(rows)==2 and "Дубляж" in rows[0],rows)
    demo.select_option("#seasonList select",label="Закадровый")
    check("Audio filter",demo.locator("#seasonList .title").count()==1 and "Закадровый" in demo.inner_text("#seasonList .title"))
    demo.select_option("#seasonList select",index=0)
    demo.locator("#seasonList .title").first.click()
    check("Preview before entering",demo.is_visible("#preview26") and demo.evaluate("!room"))
    demo.click("#other26")
    demo.locator("#seasonList .title").first.click()
    demo.click("#go26")
    demo.wait_for_function("room?.series?.episode===1")
    check("Player preview disposed", demo.locator("#probe26 iframe").count()==0)
    demo.click("#episode25")
    demo.wait_for_function("room?.series?.episode===2")
    check("Next episode", "Серия 2" in demo.inner_text("#episode25"))
    leave(demo)
    create(demo)
    demo.reload()
    ready(demo)
    check("Restore session on refresh",demo.evaluate("!!room && joined"))
    demo.evaluate("st.pos=19;document.dispatchEvent(new Event('visibilitychange'))")
    demo.wait_for_function("st.pos<1")
    check("Resume redraws room state",demo.evaluate("vid.paused && vid.currentTime<1"))
    demo.click("#remote")
    demo.click("#sound25")
    demo.click("#test26")
    demo.wait_for_function("document.querySelector('#audioHint25').textContent.includes('сигнал')")
    demo.locator("#volume25").press("Home")
    check("Movie volume",demo.evaluate("vid.volume===0"))
    demo.evaluate("vid.muted=true")
    demo.locator("#volume25").press("ArrowRight")
    check("Slider unmutes",demo.evaluate("!vid.muted && vid.volume>0"))
    demo.locator("#volume25").press("Home")
    demo.click("#restore25")
    check("Restore from zero stays paused",demo.evaluate("vid.volume===.5 && !vid.muted && vid.paused"))

    demo.click("#fsBtn")
    demo.click("#lock25")
    check("Lock fullscreen",not demo.is_visible("#fsExit"))
    demo.click("#lock25")
    demo.click("#fsExit")
    demo.evaluate("vid.currentTime=10")
    demo.wait_for_function("vid.currentTime>=9")
    leave(demo)
    demo.wait_for_selector("#continue25 button")
    demo.reload()
    demo.wait_for_selector("#continue25 button")
    check("Local progress after reload","0:10" in demo.inner_text("#continue25"))
    demo.evaluate("""() => {
        localStorage.setItem(key25+'preferences',JSON.stringify({voice:0,volume:2,auto:'broken'}));
        localStorage.setItem(key25+'history',JSON.stringify([null, {}, ...recentFilms]));
    }""")
    demo.reload()
    demo.wait_for_selector("#continue25 button")
    check("Legacy and invalid preferences", demo.evaluate("prefs.auto && prefs.buffer && prefs.voice===0 && prefs.volume===1"))
    demo.evaluate("""() => {
        Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{
          request:()=>new Promise(resolve=>window.grantScreen=()=>resolve({
            release:()=>{window.releasedScreen=true},addEventListener:()=>{}
          }))
        }})
    }""")
    create(demo)
    demo.wait_for_function("!!window.grantScreen")
    demo.wait_for_function("document.getElementById('tDur').textContent==='0:40'")
    check("Paused video duration",demo.evaluate("vid.paused"))
    demo.evaluate("""() => {
        const send=sock.emit.bind(sock);
        sock.emit=(name,...args)=>{
          if(name==='join')window.delayedJoin=()=>args[1]({ok:true,room:window.previousRoom});
          else return send(name,...args);
        };
        window.previousRoom=room;
        join(room.id);
    }""")
    leave(demo)
    demo.evaluate("grantScreen(); delayedJoin()")
    check("Delayed join and screen lock after exit",demo.evaluate("!room && !wl && window.releasedScreen"))
    demo.close()
    player_tab = tab(360, 760)
    player_tab.route(base+"/api/sites/lordfilm/film/1000", lambda r:r.fulfill(json={
        "title":"Кино", "results":[{"source":"youtube","id":"abcdefghijk","title":"Кино"}]}))
    player_tab.click("#searchOpen")
    player_tab.fill("#searchInput","https://3.lordi-film9.lol/1000/")
    player_tab.press("#searchInput","Enter")
    player_tab.wait_for_selector("#searchResults .sitem")
    check("Public player and manual mode coexist",
          "Синхронизация" in player_tab.inner_text("#searchResults") and player_tab.is_visible(".lordOpen"))
    player_tab.close()
    leader = tab(360, 760)
    guest = tab(390, 844)
    guest.click("#homeBtn")
    leader.route(base+"/api/sites/lordfilm/film/3920",lambda r:r.fulfill(json={"title":"Внешние отмели"}))
    leader.click("#searchOpen")
    leader.fill("#searchInput","https://3.lordi-film9.lol/3920/")
    leader.press("#searchInput","Enter")
    leader.wait_for_selector('#searchResults h3:text-is("Внешние отмели")')
    leader.click(".lordOpen")
    for viewer in (leader,guest):
        viewer.wait_for_selector("#manual")
        check("Shared page "+str(viewer.viewport_size["width"]),viewer.locator("#player iframe").get_attribute("src")=="https://3.lordi-film9.lol/3920/#page__player")
    leader.click("#manual summary")
    leader.fill("#manualTime","12:34")
    leader.click("#manualForm button")
    guest.wait_for_function("document.querySelector('#manualClock').innerText==='12:34'")
    leader.click("#manual summary")
    leader.click("#manualReady")
    guest.click("#manualReady")
    leader.wait_for_selector("#count")
    guest.wait_for_selector("#manualPause",timeout=8000)
    guest.wait_for_timeout(1200)
    guest.click("#manualPause")
    leader.wait_for_function("!st.playing && st.pos>754")
    check("Shared manual clock",leader.inner_text("#manualClock")==guest.inner_text("#manualClock"))
    leader.route(base+"/search?*",lambda r:r.fulfill(json={"results":[{"source":"rutube","id":"a"*32,"title":"Выбор"}]}))
    guest.route("https://rutube.ru/play/embed/**", lambda r:r.fulfill(content_type="text/html",body="""
      <script>
      window.commands=[];
      onmessage=e=>commands.push(JSON.parse(e.data));
      parent.postMessage({type:'player:ready'},'*');
      </script>"""))
    leader.click("#manual summary")
    leader.click("#manualOther")
    leader.locator("#searchResults > div > .sitem").first.click()
    check("Other viewer unaffected by preview",guest.is_visible("#manual") and leader.is_visible("#preview26"))
    leader.check("#carry26 input")
    leader.click("#go26")
    guest.wait_for_function("kind==='rt'")
    check("Switch to synced player",not guest.is_visible("#manual") and leader.evaluate("kind==='rt'"))
    check("Carry timestamp into another source",guest.evaluate("st.pos>750"))
    guest.click("#remote")
    guest.click("#sound25")
    guest.locator("#volume25").press("Home")
    guest.click("#restore25")
    frame=guest.frame(url=lambda url:url.startswith("https://rutube.ru/play/embed/"))
    frame.wait_for_function("commands.some(x=>x.type==='player:unMute')")
    check("Rutube readiness reapplies shared position",frame.evaluate("commands.some(x=>x.type==='player:setCurrentTime' && x.data.time>750)"))
    check("Rutube mute and restore",frame.evaluate("""commands.some(x=>x.type==='player:mute') &&
        commands.some(x=>x.type==='player:setVolume' && x.data.volume===.5)"""))
    guest.evaluate("""async ()=>{
      window.YT={Player:class {
        constructor(id,options){setTimeout(options.events.onReady,0);this.muted=true}
        getCurrentTime(){return 0}
        getDuration(){return 100}
        pauseVideo(){}
        playVideo(){}
        seekTo(){}
        setVolume(v){this.volume=v}
        unMute(){this.muted=false}
      }};
      await setup('https://youtu.be/abcdefghijk');
    }""")
    guest.wait_for_function("ytOk")
    guest.click("#sound25")
    guest.click("#restore25")
    check("YouTube unmutes at saved level",guest.evaluate("!yt.muted && yt.volume===50"))
    leader.close()
    guest.close()
    # Two distinct tones, no WebRTC and no microphone permission required.
    alice, bob = tab(360, 760), tab(390, 844)
    code = create(alice)
    bob.click("#openJoin")
    bob.fill("#code", code)
    bob.click("#joinBtn")
    ready(bob)
    for p, frequency in [(alice, 440), (bob, 870)]:
        p.evaluate("""freq => {
          window.RTCPeerConnection = undefined;
          navigator.mediaDevices.getUserMedia = async () => {
            const ctx=window.testCtx=new AudioContext(), osc=ctx.createOscillator();
            const out=ctx.createMediaStreamDestination();
            osc.frequency.value=freq; osc.connect(out); osc.start();
            await ctx.resume();
            return out.stream;
          };
        }""", frequency)
        p.click("#micBtn")
        p.get_by_text("Через сервер", exact=True).click()
        check("Relay requires confirmation", p.evaluate("!relayMode && !relayAudio"))
        p.click("#relayAccept")
    for p, expected_hz in [(alice, 870), (bob, 440)]:
        p.wait_for_function("relayPeers.size===1 && !![...relayPeers.values()][0].sound")
        p.evaluate("""() => {
          const {ctx,gain}=relayAudio, probe=ctx.createAnalyser();
          gain.connect(probe);
          window.voicePeak=()=>{
            const bins=new Float32Array(probe.frequencyBinCount);
            probe.getFloatFrequencyData(bins);
            return bins.indexOf(Math.max(...bins))*ctx.sampleRate/probe.fftSize;
          };
        }""")
        p.wait_for_function("f=>Math.abs(voicePeak()-f)<35", arg=expected_hz)
        check("Received remote voice tone", p.evaluate("!peers.size"), expected_hz)
    alice.click("#muteBtn")
    bob.wait_for_timeout(500)
    tick = bob.evaluate("[...relayPeers.values()][0].received")
    bob.wait_for_timeout(400)
    check("Relay mute stops frames", tick == bob.evaluate("[...relayPeers.values()][0].received"))
    alice.click("#muteBtn")
    bob.wait_for_function("t=>[...relayPeers.values()][0].received>t", arg=tick)
    alice.evaluate("sock.disconnect(); void 0")
    bob.wait_for_function("!relayPeers.size")
    alice.evaluate("sock.connect(); void 0")
    for p in (alice, bob):
        p.wait_for_function("relayPeers.size===1 && !![...relayPeers.values()][0].sound")
    for p in (alice, bob):
        p.click("#micBtn")
        check("Relay released", p.evaluate("!mic && !relayAudio && !relayPeers.size && !voiceOn"))
        p.close()
    check("JS errors absent", not errors, errors)
    print("Failed checks:", len(issues))
    b.close()
sys.exit(bool(issues))
