import type { Lang } from "@osu-pp/shared";
import { formatDay } from "./day";
import { useI18n } from "./i18n";

/**
 * What changed on the site, newest first, in every language of the site (English when a
 * line is missing). The first entry's date is the "Updated" date in the header. In a line,
 * what comes before " | " is its title.
 */
export const CHANGELOG: { date: string; text: Partial<Record<Lang, string[]>> & { en: string[] } }[] = [
  {
    date: "2026-12-24",
    text: {
      en: [
        "New Replay tab (beta): drop a .osr and watch your play with the skin of your choice. Circles, sliders, cursor and results screen now follow the skin as they do in game.",
        "Replay settings: new sliders, and the cursor size as x1, x1.5…",
        "Discord bot: 31 commands, from /recent to /card. Type a map title and pick the right difficulty from the list. Start with /link; /help shows them all.",
        "Maps for you: combine the mods as in the search (with, without, or either). The × removes a map for good.",
        "Most played (beta): the maps players at your level have most in their top.",
        "Players: any osu! player's card, and two players compared.",
        "My profile: how your pp and your rank changed over time.",
        "Links: every map has its own address and shows its pp on Discord. A search can be shared too.",
        "Pinned maps: export them as an osu! collection.",
        "Auto player: speed from 0.25× to 1.25×, and a loop between two points.",
        "Loading: a new osu!-style animation while maps and top plays load.",
        "Your data: “Delete my data” in the account menu erases everything at once.",
        "Fixed: being signed out for no reason, map length ignored in the suggestions, newly ranked maps slow to show, pp gain in taiko, catch and mania.",
      ],
      fr: [
        "Nouvel onglet Replay (bêta) : dépose un .osr et regarde ta partie avec le skin de ton choix. Cercles, sliders, curseur et écran de résultats suivent maintenant le skin comme en jeu.",
        "Réglages du replay : de nouvelles barres, et la taille du curseur en x1, x1,5…",
        "Bot Discord : 31 commandes, de /recent à /card. Tape le titre d'une map et choisis la bonne difficulté dans la liste. Commence par /link ; /help les montre toutes.",
        "Maps pour toi : combine les mods comme dans la recherche (avec, sans, ou les deux). La croix retire une map pour de bon.",
        "Les plus jouées (bêta) : les maps que les joueurs de ton niveau ont le plus dans leur top.",
        "Joueurs : la carte de n'importe quel joueur osu!, et la comparaison de deux joueurs.",
        "Mon profil : l'évolution de tes pp et de ton rang.",
        "Liens : chaque map a sa propre adresse et affiche ses pp sur Discord. Une recherche se partage aussi.",
        "Maps épinglées : export en collection osu!.",
        "Lecteur auto : vitesse de 0,25× à 1,25×, et boucle entre deux points.",
        "Chargement : une nouvelle animation façon osu! pendant que les maps et les top plays chargent.",
        "Tes données : « Supprimer mes données », dans le menu du compte, efface tout d'un coup.",
        "Corrigé : les déconnexions sans raison, la durée des maps ignorée dans les suggestions, les maps tout juste ranked longues à apparaître, le gain de pp en taiko, catch et mania.",
      ],
      es: [
        "Nueva pestaña Replay (beta): suelta un .osr y mira tu partida con la skin que quieras. Círculos, sliders, cursor y pantalla de resultados siguen ahora la skin como en el juego.",
        "Ajustes del replay: nuevas barras, y el tamaño del cursor en x1, x1,5…",
        "Bot de Discord: 31 comandos, de /recent a /card. Escribe el título de un mapa y elige la dificultad correcta en la lista. Empieza con /link; /help los muestra todos.",
        "Mapas para ti: combina los mods como en la búsqueda (con, sin o cualquiera). La × quita un mapa para siempre.",
        "Los más jugados (beta): los mapas que más tienen en su top los jugadores de tu nivel.",
        "Jugadores: la tarjeta de cualquier jugador de osu! y la comparación de dos jugadores.",
        "Mi perfil: la evolución de tus pp y de tu rango.",
        "Enlaces: cada mapa tiene su propia dirección y muestra sus pp en Discord. Una búsqueda también se puede compartir.",
        "Mapas fijados: se exportan como colección de osu!.",
        "Reproductor auto: velocidad de 0,25× a 1,25× y bucle entre dos puntos.",
        "Carga: una nueva animación al estilo osu! mientras cargan los mapas y los top plays.",
        "Tus datos: «Borrar mis datos», en el menú de la cuenta, lo elimina todo de una vez.",
        "Corregido: cierres de sesión sin motivo, duración de los mapas ignorada en las sugerencias, mapas recién ranked que tardaban en aparecer y ganancia de pp en taiko, catch y mania.",
      ],
      de: [
        "Neuer Tab Replay (Beta): Zieh eine .osr hinein und sieh dir dein Spiel mit dem Skin deiner Wahl an. Kreise, Slider, Cursor und Ergebnisbildschirm folgen dem Skin jetzt wie im Spiel.",
        "Replay-Einstellungen: neue Regler, und die Cursorgröße als x1, x1,5…",
        "Discord-Bot: 31 Befehle, von /recent bis /card. Tippe den Titel einer Map und wähle die richtige Schwierigkeit aus der Liste. Fang mit /link an; /help zeigt alle.",
        "Maps für dich: Kombiniere die Mods wie in der Suche (mit, ohne oder egal). Das × entfernt eine Map endgültig.",
        "Meistgespielt (Beta): Die Maps, die Spieler auf deinem Niveau am häufigsten in ihrem Top haben.",
        "Spieler: Die Karte jedes osu!-Spielers und zwei Spieler im Vergleich.",
        "Mein Profil: Wie sich deine pp und dein Rang entwickelt haben.",
        "Links: Jede Map hat eine eigene Adresse und zeigt ihre pp auf Discord. Auch eine Suche lässt sich teilen.",
        "Angepinnte Maps: Export als osu!-Sammlung.",
        "Auto-Player: Tempo von 0,25× bis 1,25× und eine Schleife zwischen zwei Punkten.",
        "Laden: Eine neue Animation im osu!-Stil, während Maps und Top Plays laden.",
        "Deine Daten: „Meine Daten löschen“ im Kontomenü löscht alles auf einmal.",
        "Behoben: Grundlose Abmeldungen, ignorierte Map-Länge in den Vorschlägen, neu gerankte Maps, die spät erschienen, und der pp-Gewinn in Taiko, Catch und Mania.",
      ],
      pt: [
        "Nova aba Replay (beta): solte um .osr e veja a sua partida com a skin que quiser. Círculos, sliders, cursor e tela de resultados agora seguem a skin como no jogo.",
        "Opções do replay: novas barras, e o tamanho do cursor em x1, x1,5…",
        "Bot do Discord: 31 comandos, de /recent a /card. Digite o título de um mapa e escolha a dificuldade certa na lista. Comece com /link; /help mostra todos.",
        "Mapas para você: combine os mods como na busca (com, sem ou tanto faz). O × remove um mapa de vez.",
        "Mais jogados (beta): os mapas que os jogadores do seu nível mais têm no top.",
        "Jogadores: o cartão de qualquer jogador de osu! e a comparação de dois jogadores.",
        "Meu perfil: a evolução dos seus pp e do seu rank.",
        "Links: cada mapa tem o próprio endereço e mostra os pp no Discord. Uma busca também pode ser compartilhada.",
        "Mapas fixados: exportação como coleção do osu!.",
        "Player auto: velocidade de 0,25× a 1,25× e repetição entre dois pontos.",
        "Carregamento: uma nova animação no estilo osu! enquanto os mapas e os top plays carregam.",
        "Seus dados: “Apagar meus dados”, no menu da conta, apaga tudo de uma vez.",
        "Corrigido: saídas da conta sem motivo, duração dos mapas ignorada nas sugestões, mapas recém-ranqueados que demoravam a aparecer e ganho de pp em taiko, catch e mania.",
      ],
      pl: [
        "Nowa zakładka Replay (beta): upuść plik .osr i obejrzyj swoją grę z wybranym skinem. Kółka, slidery, kursor i ekran wyników wyglądają teraz tak, jak w grze.",
        "Ustawienia replayu: nowe suwaki i rozmiar kursora jako x1, x1,5…",
        "Bot Discord: 31 komend, od /recent do /card. Wpisz tytuł mapy i wybierz właściwą trudność z listy. Zacznij od /link; /help pokazuje wszystkie.",
        "Mapy dla ciebie: łącz mody jak w wyszukiwarce (z modem, bez niego albo obojętnie). Znak × usuwa mapę na dobre.",
        "Najczęściej grane (beta): mapy, które gracze na twoim poziomie najczęściej mają w swoim topie.",
        "Gracze: karta dowolnego gracza osu! i porównanie dwóch graczy.",
        "Mój profil: jak zmieniały się twoje pp i ranga.",
        "Linki: każda mapa ma własny adres i pokazuje swoje pp na Discordzie. Wyszukiwanie też można udostępnić.",
        "Przypięte mapy: eksport jako kolekcja osu!.",
        "Odtwarzacz auto: prędkość od 0,25× do 1,25× i pętla między dwoma punktami.",
        "Ładowanie: nowa animacja w stylu osu! podczas ładowania map i top play.",
        "Twoje dane: „Usuń moje dane” w menu konta kasuje wszystko naraz.",
        "Naprawiono: wylogowania bez powodu, długość map pomijaną w propozycjach, nowe mapy ranked pojawiające się z opóźnieniem oraz zysk pp w taiko, catch i mania.",
      ],
      ru: [
        "Новая вкладка «Реплей» (бета): перетащите .osr и смотрите свою игру с любым скином. Круги, слайдеры, курсор и экран результатов теперь выглядят со скином так же, как в игре.",
        "Настройки реплея: новые ползунки и размер курсора в виде x1, x1,5…",
        "Бот для Discord: 31 команда, от /recent до /card. Введите название карты и выберите нужную сложность из списка. Начните с /link, а /help покажет все.",
        "Карты для вас: сочетайте моды как в поиске (с модом, без него или как угодно). Крестик убирает карту навсегда.",
        "Самые популярные (бета): карты, которые чаще всего есть в топе у игроков вашего уровня.",
        "Игроки: карточка любого игрока osu! и сравнение двух игроков.",
        "Мой профиль: как менялись ваши pp и ранг.",
        "Ссылки: у каждой карты свой адрес, и в Discord видны её pp. Поиском тоже можно поделиться.",
        "Закреплённые карты: экспорт в коллекцию osu!.",
        "Автоплеер: скорость от 0,25× до 1,25× и повтор между двумя точками.",
        "Загрузка: новая анимация в стиле osu!, пока загружаются карты и топ-плеи.",
        "Ваши данные: «Удалить мои данные» в меню аккаунта стирает всё сразу.",
        "Исправлено: выход из аккаунта без причины, длина карт, которая не учитывалась в подборе, позднее появление новых ranked-карт и прирост pp в taiko, catch и mania.",
      ],
      ko: [
        "새 리플레이 탭 (베타): .osr 파일을 끌어다 놓고 원하는 스킨으로 플레이를 보세요. 서클, 슬라이더, 커서, 결과 화면이 이제 게임과 똑같이 스킨을 따릅니다.",
        "리플레이 설정: 새로운 슬라이더 바, 그리고 x1, x1.5처럼 표시되는 커서 크기.",
        "Discord 봇: /recent부터 /card까지 명령어 31개. 맵 제목을 입력하고 목록에서 원하는 난이도를 고르세요. /link부터 시작하고, /help에서 모두 볼 수 있습니다.",
        "추천 맵: 검색처럼 모드를 조합하세요 (포함, 제외, 상관없음). ×를 누르면 맵이 완전히 사라집니다.",
        "많이 플레이한 맵 (베타): 비슷한 실력의 플레이어들이 탑에 가장 많이 가진 맵입니다.",
        "플레이어: 모든 osu! 플레이어의 카드와 두 플레이어 비교.",
        "내 프로필: pp와 순위의 변화.",
        "링크: 맵마다 고유 주소가 생겼고 Discord에서 pp가 표시됩니다. 검색도 공유할 수 있습니다.",
        "고정한 맵: osu! 컬렉션으로 내보내기.",
        "오토 플레이어: 0.25×~1.25× 속도와 두 지점 사이 반복.",
        "로딩: 맵과 탑 플레이를 불러오는 동안 나오는 새로운 osu! 스타일 애니메이션.",
        "내 데이터: 계정 메뉴의 “내 데이터 삭제”로 모든 것을 한 번에 지웁니다.",
        "수정: 이유 없는 로그아웃, 추천에서 무시되던 맵 길이, 늦게 나타나던 새 랭크 맵, 태고·캐치·매니아의 pp 상승량.",
      ],
      ja: [
        "新しいリプレイタブ（ベータ）：.osr をドロップすると、好きなスキンで自分のプレイを見られます。サークル、スライダー、カーソル、リザルト画面がゲームと同じようにスキンに従うようになりました。",
        "リプレイの設定：新しいスライダーと、x1、x1.5 で表示されるカーソルサイズ。",
        "Discord ボット：/recent から /card まで 31 個のコマンド。譜面のタイトルを入力して、一覧から難易度を選べます。まずは /link。/help で全部見られます。",
        "あなたへのおすすめ：検索と同じように Mod を組み合わせられます（あり、なし、どちらでも）。× で譜面を完全に外せます。",
        "よく遊ばれる譜面（ベータ）：同じくらいの実力のプレイヤーがトップに多く持つ譜面。",
        "プレイヤー：osu! プレイヤー全員のカードと、2 人の比較。",
        "マイプロフィール：pp と順位の推移。",
        "リンク：譜面ごとに専用のアドレスができ、Discord で pp が表示されます。検索も共有できます。",
        "ピン留めした譜面：osu! のコレクションとして書き出せます。",
        "オートプレイヤー：速度 0.25×〜1.25× と、2 点間のループ。",
        "読み込み：譜面やトッププレイの読み込み中に、osu! 風の新しいアニメーションが流れます。",
        "あなたのデータ：アカウントメニューの「自分のデータを削除」で、すべてを一度に消せます。",
        "修正：理由のないログアウト、おすすめで無視されていた譜面の長さ、新しい ranked 譜面の表示の遅れ、taiko・catch・mania の pp の増加分。",
      ],
      zh: [
        "新的回放标签页（测试版）：拖入 .osr，用你喜欢的皮肤观看自己的游玩。圆圈、滑条、光标和结算画面现在和游戏里一样跟随皮肤。",
        "回放设置：全新的滑块，光标大小以 x1、x1.5 显示。",
        "Discord 机器人：31 个命令，从 /recent 到 /card。输入谱面标题，在列表中选择正确的难度。先用 /link，/help 查看全部。",
        "为你推荐：像搜索一样组合 Mod（带、不带或都可以）。点 × 可永久移除谱面。",
        "热门谱面（测试版）：与你水平相近的玩家最常放进最佳成绩的谱面。",
        "玩家：任意 osu! 玩家的卡片，以及两名玩家的对比。",
        "我的资料：pp 与排名的变化。",
        "链接：每张谱面都有自己的地址，在 Discord 中会显示它的 pp。搜索也可以分享。",
        "已固定的谱面：可导出为 osu! 收藏夹。",
        "自动播放器：速度 0.25× 到 1.25×，并可在两点之间循环。",
        "加载：加载谱面和最佳成绩时，会显示全新的 osu! 风格动画。",
        "你的数据：账户菜单中的“删除我的数据”会一次性清除全部内容。",
        "已修复：无故退出登录、推荐忽略谱面长度、新 ranked 谱面出现过慢，以及 taiko、catch、mania 的 pp 增量。",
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
