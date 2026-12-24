import type { Lang } from "@osu-pp/shared";
import { useI18n } from "./i18n";

/**
 * What changed on the site, newest first, in every language of the site (English when a
 * line is missing). The first entry's date is the "Updated" date in the header.
 */
export const CHANGELOG: { date: string; text: Partial<Record<Lang, string[]>> & { en: string[] } }[] = [
  {
    date: "2026-12-24",
    text: {
      en: [
        "Maps for you now really takes map length into account (it was read as zero until now), and My profile shows your usual length.",
        "You are no longer signed out for no reason when osu! is slow or when several pages load at once.",
        "Taiko, catch and mania: My profile and Maps for you open on your main mode, the pp gain on the cards is counted in the right mode, and you can pin a map from its page.",
        "Newly ranked maps now show within about a day for every mod combination and every mode, and maps edited by their mapper are computed again.",
        "Search: Enter always opens a result for what you typed, and links pasted without https:// work.",
        "Going back from a map returns to the same place in the list, and a muted preview stays muted.",
      ],
      fr: [
        "Maps for you tient maintenant vraiment compte de la durée des maps (elle était lue comme nulle jusqu'ici), et Mon profil affiche ta durée habituelle.",
        "Tu n'es plus déconnecté sans raison quand osu! est lent ou quand plusieurs pages chargent en même temps.",
        "Taiko, catch et mania : Mon profil et Maps for you s'ouvrent sur ton mode principal, le gain de pp des cartes est compté dans le bon mode, et tu peux épingler une map depuis sa page.",
        "Les maps tout juste ranked apparaissent en un jour environ pour toutes les combinaisons de mods et tous les modes, et les maps modifiées par leur mappeur sont recalculées.",
        "Recherche : Entrée ouvre toujours un résultat de ce que tu as tapé, et les liens collés sans https:// fonctionnent.",
        "Revenir d'une map te ramène au même endroit de la liste, et un aperçu coupé reste coupé.",
      ],
      es: [
        "Mapas para ti ahora sí tiene en cuenta la duración de los mapas (hasta ahora se leía como cero), y Mi perfil muestra tu duración habitual.",
        "Ya no se cierra tu sesión sin motivo cuando osu! va lento o cuando se cargan varias páginas a la vez.",
        "Taiko, catch y mania: Mi perfil y Mapas para ti se abren en tu modo principal, la ganancia de pp de las tarjetas se cuenta en el modo correcto y puedes fijar un mapa desde su página.",
        "Los mapas recién rankeados aparecen en un día aproximadamente para todas las combinaciones de mods y todos los modos, y los mapas editados por su mapper se vuelven a calcular.",
        "Búsqueda: Enter siempre abre un resultado de lo que has escrito, y funcionan los enlaces pegados sin https://.",
        "Al volver de un mapa regresas al mismo punto de la lista, y una vista previa silenciada sigue silenciada.",
      ],
      de: [
        "Maps für dich berücksichtigt jetzt wirklich die Länge der Maps (sie wurde bisher als null gelesen), und Mein Profil zeigt deine übliche Länge.",
        "Du wirst nicht mehr grundlos abgemeldet, wenn osu! langsam ist oder mehrere Seiten gleichzeitig laden.",
        "Taiko, Catch und Mania: Mein Profil und Maps für dich öffnen in deinem Hauptmodus, der pp-Gewinn auf den Karten zählt im richtigen Modus, und du kannst eine Map auf ihrer Seite anpinnen.",
        "Neu gerankte Maps erscheinen für alle Mod-Kombinationen und Modi innerhalb von etwa einem Tag, und vom Mapper geänderte Maps werden neu berechnet.",
        "Suche: Enter öffnet immer ein Ergebnis zu deiner Eingabe, und Links ohne https:// funktionieren.",
        "Zurück von einer Map landest du an derselben Stelle der Liste, und eine stummgeschaltete Vorschau bleibt stumm.",
      ],
      pt: [
        "Mapas para você agora realmente considera a duração dos mapas (até agora era lida como zero), e Meu perfil mostra sua duração habitual.",
        "Você não é mais desconectado sem motivo quando o osu! está lento ou quando várias páginas carregam ao mesmo tempo.",
        "Taiko, catch e mania: Meu perfil e Mapas para você abrem no seu modo principal, o ganho de pp dos cartões é contado no modo certo, e você pode fixar um mapa na página dele.",
        "Mapas recém-rankeados aparecem em cerca de um dia para todas as combinações de mods e todos os modos, e mapas editados pelo mapper são recalculados.",
        "Busca: Enter sempre abre um resultado do que você digitou, e links colados sem https:// funcionam.",
        "Ao voltar de um mapa você retorna ao mesmo ponto da lista, e uma prévia silenciada continua silenciada.",
      ],
      pl: [
        "Mapy dla ciebie naprawdę uwzględniają teraz długość map (dotąd była odczytywana jako zero), a Mój profil pokazuje twoją typową długość.",
        "Nie jesteś już wylogowywany bez powodu, gdy osu! działa wolno lub gdy kilka stron ładuje się naraz.",
        "Taiko, catch i mania: Mój profil i Mapy dla ciebie otwierają się w twoim głównym trybie, zysk pp na kartach liczony jest we właściwym trybie, a mapę można przypiąć z jej strony.",
        "Nowo zrankowane mapy pojawiają się w ciągu około doby dla wszystkich kombinacji modów i trybów, a mapy zmienione przez mappera są przeliczane.",
        "Wyszukiwanie: Enter zawsze otwiera wynik dla wpisanego tekstu, a linki bez https:// działają.",
        "Powrót z mapy prowadzi w to samo miejsce listy, a wyciszony podgląd pozostaje wyciszony.",
      ],
      ru: [
        "Карты для вас теперь действительно учитывают длину карт (раньше она читалась как ноль), а Мой профиль показывает вашу обычную длину.",
        "Вас больше не разлогинивает без причины, когда osu! отвечает медленно или когда загружается несколько страниц сразу.",
        "Taiko, catch и mania: Мой профиль и Карты для вас открываются в вашем основном режиме, прирост pp на карточках считается в нужном режиме, а карту можно закрепить с её страницы.",
        "Новые рейтинговые карты появляются примерно за день для всех сочетаний модов и всех режимов, а изменённые маппером карты пересчитываются.",
        "Поиск: Enter всегда открывает результат по введённому тексту, а ссылки без https:// работают.",
        "При возврате с карты вы попадаете в то же место списка, а выключенный звук превью остаётся выключенным.",
      ],
      ko: [
        "추천 맵이 이제 맵 길이를 실제로 반영합니다(지금까지는 0으로 읽혔습니다). 내 프로필에도 평소 길이가 표시됩니다.",
        "osu!가 느리거나 여러 페이지가 동시에 로드될 때 이유 없이 로그아웃되지 않습니다.",
        "태고, 캐치, 매니아: 내 프로필과 추천 맵이 주 모드로 열리고, 카드의 pp 증가가 올바른 모드로 계산되며, 맵 페이지에서 맵을 고정할 수 있습니다.",
        "새로 랭크된 맵이 모든 모드 조합과 모든 게임 모드에서 약 하루 안에 표시되고, 매퍼가 수정한 맵은 다시 계산됩니다.",
        "검색: Enter가 항상 입력한 내용의 결과를 열고, https:// 없이 붙여넣은 링크도 작동합니다.",
        "맵에서 돌아오면 목록의 같은 위치로 돌아가며, 음소거한 미리듣기는 음소거 상태로 유지됩니다.",
      ],
      ja: [
        "おすすめマップがマップの長さを実際に考慮するようになりました（これまでは 0 と読まれていました）。マイプロフィールにも普段の長さが表示されます。",
        "osu! が遅いときや複数のページを同時に読み込んだときに、理由なくログアウトされることがなくなりました。",
        "太鼓・キャッチ・マニア：マイプロフィールとおすすめマップがメインモードで開き、カードの pp 増加は正しいモードで計算され、マップのページからピン留めできます。",
        "新しいランクマップが、すべての Mod の組み合わせとモードで約 1 日以内に表示され、マッパーが更新したマップは再計算されます。",
        "検索：Enter は常に入力した内容の結果を開き、https:// なしのリンクも使えます。",
        "マップから戻るとリストの同じ位置に戻り、ミュートしたプレビューはミュートのままです。",
      ],
      zh: [
        "为你推荐现在真正考虑谱面时长（之前一直被读成 0），我的资料也会显示你常玩的时长。",
        "osu! 响应慢或同时加载多个页面时，不会再无故退出登录。",
        "太鼓、接水果和下落式：我的资料和为你推荐会以你的主模式打开，卡片上的 pp 增长按正确的模式计算，并且可以在谱面页面标记谱面。",
        "新 Ranked 谱面约一天内就会在所有 Mod 组合和所有模式中出现，被作者修改过的谱面会重新计算。",
        "搜索：按 Enter 总会打开你所输入内容的结果，粘贴不带 https:// 的链接也可以。",
        "从谱面返回时会回到列表的原位置，静音的试听会保持静音。",
      ],
    },
  },
  {
    date: "2026-11-15",
    text: {
      en: [
        "Maps for you now also learns from what players like you play: the site collects the top plays of thousands of players (every rank, all 4 modes) and favours the maps that players with a top like yours (same maps, same mods, similar pp) have and you don't, still combined with your pp gain, farm score, mods, style and length.",
        "Newly ranked maps that nobody has played yet keep coming through the usual method.",
      ],
      fr: [
        "Maps for you apprend aussi de ce que jouent les joueurs comme vous : le site collecte les top plays de milliers de joueurs (tous les rangs, les 4 modes) et met en avant les maps que les joueurs au top proche du vôtre (mêmes maps, mêmes mods, pp proches) ont et que vous n'avez pas, toujours avec votre gain de pp, le score farm, vos mods, votre style et la durée.",
        "Les maps tout juste ranked, que personne n'a encore jouées, continuent d'arriver par la méthode habituelle.",
      ],
      es: [
        "Mapas para ti ahora también aprende de lo que juegan jugadores como tú: el sitio recopila las mejores jugadas de miles de jugadores (todos los rangos, los 4 modos) y da prioridad a los mapas que tienen los jugadores con un top parecido al tuyo (mismos mapas, mismos mods, pp similares) y tú no, siempre junto con tu ganancia de pp, el índice farm, tus mods, tu estilo y la duración.",
        "Los mapas recién rankeados que nadie ha jugado todavía siguen llegando por el método habitual.",
      ],
      de: [
        "Maps für dich lernt jetzt auch davon, was Spieler wie du spielen: Die Seite sammelt die Top-Plays tausender Spieler (alle Ränge, alle 4 Modi) und bevorzugt Maps, die Spieler mit einer ähnlichen Top (gleiche Maps, gleiche Mods, ähnliche pp) haben und du nicht, weiterhin kombiniert mit deinem pp-Gewinn, Farm-Wert, deinen Mods, deinem Stil und der Länge.",
        "Neu gerankte Maps, die noch niemand gespielt hat, kommen weiterhin über die bisherige Methode.",
      ],
      pt: [
        "Mapas para você agora também aprende com o que jogam jogadores como você: o site coleta as melhores jogadas de milhares de jogadores (todos os ranks, os 4 modos) e prioriza os mapas que jogadores com um top parecido com o seu (mesmos mapas, mesmos mods, pp parecidos) têm e você não, sempre junto com seu ganho de pp, índice farm, seus mods, seu estilo e a duração.",
        "Mapas recém-rankeados que ninguém jogou ainda continuam chegando pelo método habitual.",
      ],
      pl: [
        "Mapy dla ciebie uczą się teraz także z tego, w co grają gracze podobni do ciebie: strona zbiera najlepsze wyniki tysięcy graczy (wszystkie rangi, 4 tryby) i promuje mapy, które mają gracze o podobnym topie (te same mapy, te same mody, podobne pp), a ty nie, nadal razem z zyskiem pp, wskaźnikiem farmu, twoimi modami, stylem i długością.",
        "Nowo zrankowane mapy, w które nikt jeszcze nie grał, nadal trafiają przez dotychczasową metodę.",
      ],
      ru: [
        "Карты для вас теперь учатся и на том, во что играют похожие на вас игроки: сайт собирает лучшие результаты тысяч игроков (все ранги, все 4 режима) и выдвигает карты, которые есть в топе у игроков с похожим топом (те же карты, те же моды, близкие pp), а у вас нет — по-прежнему с учётом прироста pp, фарм-индекса, ваших модов, стиля и длины.",
        "Новые рейтинговые карты, в которые ещё никто не играл, по-прежнему подбираются обычным способом.",
      ],
      ko: [
        "추천 맵이 이제 당신과 비슷한 플레이어들이 하는 맵에서도 배웁니다: 사이트가 수천 명의 최고 기록(모든 순위, 4개 모드)을 모아, 당신과 비슷한 탑(같은 맵, 같은 모드, 비슷한 pp)을 가진 플레이어들은 있고 당신은 없는 맵을 우선합니다. pp 증가, 파밍 지수, 모드, 스타일, 길이도 계속 반영됩니다.",
        "아직 아무도 플레이하지 않은 새로 랭크된 맵은 기존 방식으로 계속 추천됩니다.",
      ],
      ja: [
        "おすすめマップが、あなたに似たプレイヤーが遊ぶマップからも学ぶようになりました：数千人のトッププレイ（全順位・4モード）を集め、あなたに近いトップ（同じマップ、同じMod、近いpp）を持つプレイヤーにはあってあなたにはないマップを優先します。pp の伸び、ファーム指数、Mod、スタイル、長さも引き続き考慮します。",
        "まだ誰もプレイしていない新しいランクマップは、これまでの方法で引き続き表示されます。",
      ],
      zh: [
        "为你推荐现在也会参考和你相似的玩家在玩什么：网站收集数千名玩家的最佳成绩（所有排名、4 个模式），优先推荐与你 BP 相近（相同谱面、相同 Mod、相近 pp）的玩家有而你没有的谱面，同时继续结合你的 pp 增长、刷分指数、Mod、风格和时长。",
        "还没人玩过的新 Ranked 谱面仍按原来的方式推荐。",
      ],
    },
  },
  {
    date: "2026-11-14",
    text: {
      en: [
        "Search fix: a title with more than 100 results (like \"REASON\") now finds every map; before, the results past the first 100 were missing.",
        "Newly ranked maps now show up in the lists within a day (it could take several days).",
        "Search bar: maps whose title is exactly what you typed come first (a newly ranked set no longer sinks under older popular ones), and 12 results instead of 8.",
      ],
      fr: [
        "Correction de la recherche : un titre qui a plus de 100 résultats (comme « REASON ») trouve maintenant toutes les maps ; avant, celles au-delà des 100 premières manquaient.",
        "Les maps tout juste ranked apparaissent dans les listes en moins d'un jour (avant, ça pouvait prendre plusieurs jours).",
        "Barre de recherche : les maps dont le titre est exactement ce que vous tapez passent en premier (un set tout juste ranked ne coule plus sous les anciens plus joués), et 12 résultats au lieu de 8.",
      ],
      es: [
        "Búsqueda corregida: un título con más de 100 resultados (como \"REASON\") ahora encuentra todos los mapas; antes faltaban los que pasaban de los 100 primeros.",
        "Los mapas recién rankeados aparecen en las listas en menos de un día (antes podía tardar varios días).",
        "Barra de búsqueda: los mapas cuyo título es exactamente lo que escribes salen primero (un set recién rankeado ya no queda por debajo de los antiguos más jugados), y 12 resultados en vez de 8.",
      ],
      de: [
        "Suche repariert: Ein Titel mit mehr als 100 Treffern (wie \"REASON\") findet jetzt alle Maps; vorher fehlten alle nach den ersten 100.",
        "Neu gerankte Maps erscheinen jetzt innerhalb eines Tages in den Listen (vorher konnte es mehrere Tage dauern).",
        "Suchleiste: Maps, deren Titel genau deiner Eingabe entspricht, kommen zuerst (ein neu gerankter Set rutscht nicht mehr unter ältere, viel gespielte), und 12 statt 8 Ergebnisse.",
      ],
      pt: [
        "Busca corrigida: um título com mais de 100 resultados (como \"REASON\") agora encontra todos os mapas; antes, os que passavam dos 100 primeiros faltavam.",
        "Mapas recém-rankeados aparecem nas listas em menos de um dia (antes podia levar vários dias).",
        "Barra de busca: mapas cujo título é exatamente o que você digitou vêm primeiro (um set recém-rankeado não fica mais abaixo dos antigos mais jogados), e 12 resultados em vez de 8.",
      ],
      pl: [
        "Poprawka wyszukiwania: tytuł z ponad 100 wynikami (np. \"REASON\") znajduje teraz wszystkie mapy; wcześniej brakowało tych po pierwszych 100.",
        "Nowo zrankowane mapy pojawiają się na listach w ciągu doby (wcześniej mogło to trwać kilka dni).",
        "Pasek wyszukiwania: mapy, których tytuł to dokładnie wpisany tekst, są pierwsze (nowo zrankowany set nie spada już pod starsze, popularne), i 12 wyników zamiast 8.",
      ],
      ru: [
        "Исправлен поиск: название с более чем 100 результатами (например, \"REASON\") теперь находит все карты; раньше всё после первых 100 пропадало.",
        "Новые рейтинговые карты появляются в списках в течение суток (раньше это могло занять несколько дней).",
        "Строка поиска: карты, название которых точно совпадает с запросом, идут первыми (новый рейтинговый сет больше не тонет под старыми популярными), и 12 результатов вместо 8.",
      ],
      ko: [
        "검색 수정: 결과가 100개를 넘는 제목(예: \"REASON\")도 이제 모든 맵을 찾습니다. 이전에는 처음 100개 이후의 결과가 빠졌습니다.",
        "새로 랭크된 맵이 하루 안에 목록에 나타납니다(이전에는 며칠이 걸릴 수 있었습니다).",
        "검색창: 입력한 것과 제목이 정확히 같은 맵이 먼저 나옵니다(새로 랭크된 세트가 더 이상 인기 있는 예전 세트 아래로 밀리지 않습니다). 결과도 8개에서 12개로 늘었습니다.",
      ],
      ja: [
        "検索を修正：結果が100件を超えるタイトル（\"REASON\" など）でも全マップが見つかるようになりました。以前は最初の100件以降が抜けていました。",
        "新しくランクされたマップが1日以内にリストに表示されるようになりました（以前は数日かかることがありました）。",
        "検索バー：入力と完全に一致するタイトルのマップが先頭に表示されます（新しくランクされたセットが人気の古いセットの下に埋もれなくなりました）。結果も8件から12件に増えました。",
      ],
      zh: [
        "搜索修复：结果超过 100 个的标题（如 \"REASON\"）现在能找到所有谱面；之前前 100 个之后的结果会丢失。",
        "新 Ranked 的谱面现在一天内就会出现在列表中（之前可能要好几天）。",
        "搜索栏：标题与输入完全一致的谱面排在最前（新 Ranked 的谱面集不再被更热门的旧谱面压下去），结果也从 8 个增加到 12 个。",
      ],
    },
  },
  {
    date: "2026-11-13",
    text: {
      en: [
        "Taiko, catch and mania players: your profile, pp, rank and top plays now come from your main mode on osu! (they were always read as osu!standard before, so mania players saw 0 pp).",
        "New game mode switch (osu!, taiko, catch, mania) on My profile and Maps for you.",
        "If I had FC'd now works in every mode, with the rank from that mode's ranking.",
        "Maps for you now works in taiko, catch and mania: your pp range, your mods and maps of a similar length.",
        "The pp gain and new rank on a map page now only show for maps of your mode.",
        "My profile loads much faster: only your top 20 is recomputed.",
        "Watch auto now works for taiko, catch and mania maps too.",
        "The auto player waits for the music: it starts with the song, and the play button starts the song first.",
      ],
      fr: [
        "Joueurs taiko, catch et mania : votre profil, vos pp, votre rang et vos top plays viennent maintenant de votre mode principal sur osu! (avant, tout était lu en osu! standard, d'où 0 pp pour les joueurs mania).",
        "Nouveau choix du mode (osu!, taiko, catch, mania) sur Mon profil et Maps for you.",
        "Si j'avais FC marche maintenant dans tous les modes, avec le rang du classement de ce mode.",
        "Maps for you marche en taiko, catch et mania : votre plage de pp, vos mods et des maps de durée proche.",
        "Le gain de pp et le nouveau rang sur la page d'une map ne s'affichent que pour les maps de votre mode.",
        "Mon profil charge beaucoup plus vite : seul votre top 20 est recalculé.",
        "Voir l'auto marche aussi pour les maps taiko, catch et mania.",
        "Le lecteur auto attend la musique : il démarre avec le son, et le bouton lecture lance d'abord le son.",
      ],
      es: [
        "Jugadores de taiko, catch y mania: tu perfil, tus pp, tu rango y tus mejores jugadas ahora vienen de tu modo principal en osu! (antes todo se leía como osu!standard, por eso los jugadores de mania veían 0 pp).",
        "Nuevo selector de modo (osu!, taiko, catch, mania) en Mi perfil y Mapas para ti.",
        "Si hubiera hecho FC ahora funciona en todos los modos, con el rango de la clasificación de ese modo.",
        "Mapas para ti ahora funciona en taiko, catch y mania: tu rango de pp, tus mods y mapas de duración parecida.",
        "La ganancia de pp y el nuevo rango en la página de un mapa solo se muestran en mapas de tu modo.",
        "Mi perfil carga mucho más rápido: solo se recalcula tu top 20.",
        "Ver auto ahora también funciona en mapas de taiko, catch y mania.",
        "El reproductor auto espera a la música: empieza con la canción, y el botón de reproducir inicia primero la canción.",
      ],
      de: [
        "Taiko-, Catch- und Mania-Spieler: Dein Profil, deine pp, dein Rang und deine Top-Plays kommen jetzt aus deinem Hauptmodus auf osu! (vorher wurde alles als osu!standard gelesen, daher sahen Mania-Spieler 0 pp).",
        "Neue Modusauswahl (osu!, taiko, catch, mania) bei Mein Profil und Maps für dich.",
        "Hätte ich FC gemacht funktioniert jetzt in jedem Modus, mit dem Rang aus der Rangliste dieses Modus.",
        "Maps für dich funktioniert jetzt in taiko, catch und mania: dein pp-Bereich, deine Mods und Maps ähnlicher Länge.",
        "pp-Gewinn und neuer Rang auf einer Map-Seite erscheinen nur noch bei Maps deines Modus.",
        "Mein Profil lädt viel schneller: Nur deine Top 20 wird neu berechnet.",
        "Auto ansehen funktioniert jetzt auch für taiko-, catch- und mania-Maps.",
        "Der Auto-Player wartet auf die Musik: Er startet mit dem Song, und der Play-Button startet zuerst den Song.",
      ],
      pt: [
        "Jogadores de taiko, catch e mania: seu perfil, seus pp, seu rank e suas melhores jogadas agora vêm do seu modo principal no osu! (antes tudo era lido como osu!standard, por isso jogadores de mania viam 0 pp).",
        "Novo seletor de modo (osu!, taiko, catch, mania) em Meu perfil e Mapas para você.",
        "Se eu tivesse feito FC agora funciona em todos os modos, com o rank do ranking desse modo.",
        "Mapas para você agora funciona em taiko, catch e mania: sua faixa de pp, seus mods e mapas de duração parecida.",
        "O ganho de pp e o novo rank na página de um mapa só aparecem em mapas do seu modo.",
        "Meu perfil carrega muito mais rápido: só o seu top 20 é recalculado.",
        "Ver auto agora também funciona em mapas de taiko, catch e mania.",
        "O player auto espera a música: começa junto com a música, e o botão de play inicia a música primeiro.",
      ],
      pl: [
        "Gracze taiko, catch i mania: twój profil, pp, ranga i najlepsze wyniki pochodzą teraz z twojego głównego trybu w osu! (wcześniej wszystko było czytane jako osu!standard, więc gracze mania widzieli 0 pp).",
        "Nowy wybór trybu (osu!, taiko, catch, mania) w Moim profilu i Mapach dla ciebie.",
        "Gdybym zrobił FC działa teraz w każdym trybie, z rangą z rankingu tego trybu.",
        "Mapy dla ciebie działają teraz w taiko, catch i mania: twój zakres pp, twoje mody i mapy o podobnej długości.",
        "Zysk pp i nowa ranga na stronie mapy pokazują się tylko dla map twojego trybu.",
        "Mój profil ładuje się dużo szybciej: przeliczane jest tylko twoje top 20.",
        "Oglądanie auto działa teraz też dla map taiko, catch i mania.",
        "Odtwarzacz auto czeka na muzykę: startuje razem z piosenką, a przycisk odtwarzania najpierw włącza piosenkę.",
      ],
      ru: [
        "Игроки taiko, catch и mania: ваш профиль, pp, ранг и лучшие результаты теперь берутся из вашего основного режима в osu! (раньше всё читалось как osu!standard, поэтому у игроков mania было 0 pp).",
        "Новый выбор режима (osu!, taiko, catch, mania) в Моём профиле и Картах для вас.",
        "«Если бы я сделал FC» теперь работает во всех режимах, с рангом из рейтинга этого режима.",
        "Карты для вас теперь работают в taiko, catch и mania: ваш диапазон pp, ваши моды и карты похожей длины.",
        "Прирост pp и новый ранг на странице карты показываются только для карт вашего режима.",
        "Мой профиль загружается намного быстрее: пересчитывается только ваш топ-20.",
        "Просмотр auto теперь работает и для карт taiko, catch и mania.",
        "Auto-плеер ждёт музыку: он стартует вместе с песней, а кнопка воспроизведения сначала запускает песню.",
      ],
      ko: [
        "태고, 캐치, 매니아 플레이어: 프로필, pp, 순위, 최고 기록이 이제 osu!의 주 모드에서 가져옵니다(이전에는 모두 osu!standard로 읽어서 매니아 플레이어는 0pp로 보였습니다).",
        "내 프로필과 추천 맵에 모드 선택(osu!, taiko, catch, mania)이 생겼습니다.",
        "풀콤했다면이 이제 모든 모드에서 작동하며, 해당 모드 랭킹의 순위를 보여줍니다.",
        "추천 맵이 이제 태고, 캐치, 매니아에서도 작동합니다: 당신의 pp 범위, 모드, 비슷한 길이의 맵.",
        "맵 페이지의 pp 증가와 새 순위는 이제 당신의 모드 맵에서만 표시됩니다.",
        "내 프로필이 훨씬 빨리 로드됩니다: 상위 20개만 다시 계산합니다.",
        "오토 보기가 이제 태고, 캐치, 매니아 맵에서도 작동합니다.",
        "오토 플레이어가 음악을 기다립니다: 노래와 함께 시작하며, 재생 버튼은 먼저 노래를 시작합니다.",
      ],
      ja: [
        "太鼓・キャッチ・マニアのプレイヤーへ：プロフィール、pp、順位、トッププレイが osu! のメインモードから取得されるようになりました（以前はすべて osu!standard として読み込まれ、マニアのプレイヤーは 0pp と表示されていました）。",
        "マイプロフィールとおすすめマップにモード切り替え（osu!、taiko、catch、mania）を追加しました。",
        "「もしFCしていたら」が全モードで使えるようになり、そのモードのランキングでの順位を表示します。",
        "おすすめマップが太鼓・キャッチ・マニアでも使えるようになりました：あなたの pp 範囲、Mod、近い長さのマップ。",
        "マップページの pp 増加と新しい順位は、あなたのモードのマップでのみ表示されます。",
        "マイプロフィールの読み込みが大幅に速くなりました：再計算するのはトップ20だけです。",
        "オート再生が太鼓・キャッチ・マニアのマップでも使えるようになりました。",
        "オートプレイヤーは音楽を待ちます：曲と一緒に始まり、再生ボタンはまず曲を流します。",
      ],
      zh: [
        "太鼓、接水果和下落式玩家：你的资料、pp、排名和最佳成绩现在来自你在 osu! 的主模式（之前全部按 osu!standard 读取，所以下落式玩家显示 0 pp）。",
        "我的资料和为你推荐中新增模式切换（osu!、taiko、catch、mania）。",
        "「如果我全连了」现在支持所有模式，并显示该模式排行榜中的排名。",
        "为你推荐现在支持太鼓、接水果和下落式：你的 pp 范围、你的 Mod 和时长相近的谱面。",
        "谱面页面的 pp 增长和新排名现在只对你所在模式的谱面显示。",
        "我的资料加载快了很多：只重新计算你的前 20。",
        "观看 auto 现在也支持太鼓、接水果和下落式谱面。",
        "auto 播放器会等待音乐：随歌曲一起开始，播放按钮会先启动歌曲。",
      ],
    },
  },
];

export const LAST_UPDATE = CHANGELOG[0].date;

export function formatDay(date: string, lang: string, year = true): string {
  try {
    return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", ...(year ? { year: "numeric" as const } : {}), timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}

export function ChangelogPage() {
  const { t, lang } = useI18n();
  return (
    <section className="panel changelog-page">
      <h1>{t.changelogTitle}</h1>
      {CHANGELOG.map((entry) => (
        <article key={entry.date} className="changelog-entry">
          <h2>
            <time dateTime={entry.date}>{formatDay(entry.date, lang)}</time>
          </h2>
          <ul>
            {(entry.text[lang] ?? entry.text.en).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </article>
      ))}
    </section>
  );
}
