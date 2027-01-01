import { CREATOR_PROFILE } from "./Feedback";
import { useI18n } from "./i18n";

/**
 * Legal notice (French LCEN, non-professional publisher who stays anonymous: only the host is
 * named, the host has the publisher's identity) and privacy notice. French for French, English
 * for every other language.
 */
export function LegalPage() {
  const { lang } = useI18n();
  return <section className="panel legal-page">{lang === "fr" ? <French /> : <English />}</section>;
}

function Host() {
  return (
    <address>
      netcup GmbH
      <br />
      Emmy-Noether-Straße 10, 76131 Karlsruhe, Allemagne / Germany
      <br />
      +49 721 7540755-0 · impressum@netcup.com ·{" "}
      <a href="https://www.netcup.com" target="_blank" rel="noreferrer">
        netcup.com
      </a>
    </address>
  );
}

function Out({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function Profile({ label }: { label: string }) {
  return (
    <a href={CREATOR_PROFILE} target="_blank" rel="noreferrer">
      {label}
    </a>
  );
}

function French() {
  return (
    <>
      <h2>Mentions légales et confidentialité</h2>
      <p className="legal-updated">Mis à jour le 27 décembre 2026</p>

      <h3>En bref</h3>
      <ul>
        <li>Pas de publicité, pas de pistage, aucune donnée vendue ni louée.</li>
        <li>Sans connexion, le site ne sait pas qui tu es et ne garde pas ton adresse IP.</li>
        <li>
          Tu peux effacer toutes tes données toi-même, tout de suite : menu de ton compte, « Supprimer mes données ».
        </li>
      </ul>

      <h3>Éditeur</h3>
      <p>
        how-much-is-it.com est un site personnel, gratuit et sans publicité, édité à titre non professionnel par TYROOOO (pseudo osu!). Comme le permet l'article 1-1, II de la loi
        n° 2004-575 du 21 juin 2004 (LCEN), l'éditeur a choisi de rester anonyme ; ses coordonnées ont été communiquées à l'hébergeur. Il est aussi responsable du traitement des
        données décrites ici.
      </p>
      <p>
        Contact : <Profile label="profil osu! de TYROOOO" /> ou le bouton « Avis » en haut du site.
      </p>

      <h3>Hébergeur</h3>
      <Host />
      <p>
        Le trafic passe par Cloudflare, Inc. (États-Unis), qui protège le site, voit donc ton adresse IP et indique le pays du visiteur (
        <Out href="https://www.cloudflare.com/privacypolicy/">sa politique de confidentialité</Out>).
      </p>

      <h3>Site non officiel</h3>
      <p>
        Site non officiel, sans lien avec osu! ni ppy Pty Ltd. « osu! » est une marque de ppy Pty Ltd. Les maps, images, musiques et aperçus restent la propriété de leurs
        artistes et mappeurs ; les données viennent de l'API publique d'osu!. Les valeurs de pp sont calculées avec rosu-pp et sont des estimations.
      </p>
      <p>Un ayant droit qui souhaite le retrait d'un contenu peut écrire via le contact ci-dessus : il sera retiré rapidement.</p>

      <h3>Cookies et réglages</h3>
      <ul>
        <li>Aucun cookie publicitaire, de pistage ou de mesure d'audience. Sans connexion, le site n'en pose aucun (Cloudflare peut en ajouter un, technique, contre les robots).</li>
        <li>
          Si tu te connectes avec osu! : <code>hmi_login</code> protège la connexion pendant qu'elle se fait et <code>hmi_back</code> retient la page où revenir (10 minutes), <code>hmi_session</code> te garde connecté (60 jours au
          plus, effacé à la déconnexion), et <code>hmi_login_error</code> affiche le message si la connexion échoue (2 minutes). Ils sont nécessaires au service, donc sans
          bandeau de consentement.
        </li>
        <li>
          Ton navigateur garde tes réglages : langue, volume, taille du lecteur, réglages des replays, filtres, accuracy et miss choisis, maps et joueurs vus récemment, maps tirées par Random, nouveautés d'amis déjà vues, maps épinglées hors connexion. Ils
          restent sur ton appareil et ne servent à aucune statistique.
        </li>
      </ul>

      <h3>Statistiques de visite</h3>
      <ul>
        <li>Mesure faite par le site lui-même, sans service tiers (pas de Google Analytics).</li>
        <li>
          Ton adresse IP n'est jamais enregistrée. Pour compter les visiteurs d'une journée, l'IP et le navigateur sont mélangés à une clé qui change chaque jour (empreinte
          non réversible) ; la clé de la veille est effacée, donc personne ne peut être suivi d'un jour à l'autre.
        </li>
        <li>
          Ce qui est compté : pages vues, durée de visite, pays (donné par Cloudflare), langue, type d'appareil, navigateur, système, largeur d'écran, site d'où tu viens,
          maps ouvertes et fonctions utilisées. Seulement des totaux, par heure ou par jour. Les pages de joueurs sont comptées ensemble : le site ne note pas quel joueur a été regardé.
        </li>
        <li>
          Le serveur ne garde pas de journal d'accès. Ton adresse IP reste une ou deux minutes en mémoire, dix pour les avis, pour bloquer les robots qui envoient trop de
          requêtes, puis disparaît.
        </li>
        <li>
          Pour surveiller les pannes, le serveur compte aussi les requêtes, leur durée et les erreurs, celles de la page comprises : le message et le type de page, jamais
          qui les a rencontrées. Gardé trois mois.
        </li>
      </ul>

      <h3>Connexion avec osu!</h3>
      <ul>
        <li>La connexion passe par osu! (OAuth) : le site ne voit jamais ton mot de passe et ne demande que la lecture de ton profil public et de ta liste d'amis.</li>
        <li>
          Ta liste d'amis sert à l'onglet Amis et aux scores de tes amis sur une map. Elle est lue chez osu! quand tu utilises le site, gardée un moment en mémoire, jamais
          enregistrée, et montrée à toi seul. De tes amis, le site ne lit que ce qui est public : pseudo, avatar, pp et meilleurs scores.
          Ces meilleurs scores sont gardés sur le serveur avec l'id osu! de leur auteur, un mois au plus après la dernière lecture, sans dire de qui il est l'ami.
        </li>
        <li>
          Sont conservés : ton id et ton pseudo osu!, ton profil public et tes meilleurs scores (suggestions, carte de profil), tes maps épinglées ou marquées, tes pp
          et ton rang relevés une fois par jour pour la courbe d'évolution (deux ans au plus), et les jetons de connexion fournis par osu!.
        </li>
        <li>
          Les jetons sont supprimés à la déconnexion ou après 60 jours ; tu peux aussi révoquer l'accès à tout moment dans les paramètres de ton compte osu! (OAuth). Le reste est
          gardé jusqu'à ce que tu le supprimes, ou jusqu'à deux ans sans visite.
        </li>
      </ul>

      <h3>Données publiques des joueurs osu!</h3>
      <ul>
        <li>
          Pour savoir ce que jouent les joueurs de ton niveau, le site relève par l'API publique d'osu! les meilleurs scores d'environ 21 000 joueurs, qu'ils utilisent le site ou
          non : leur id osu!, les maps de leur top, les mods et les pp. Ni pseudo, ni pays, ni profil. Chaque relevé est remplacé par un nouveau après une semaine.
        </li>
        <li>
          Les pages de joueurs et les comparaisons montrent ce que tout le monde voit déjà sur osu! (pseudo, pays, avatar, rang, pp, meilleurs scores). Elles sont faites à la
          demande, gardées en mémoire quelques minutes, jamais enregistrées, et les moteurs de recherche ont pour consigne de ne pas les afficher.
        </li>
        <li>
          Tu ne veux pas y figurer ? Connecte-toi puis choisis « Supprimer mes données », ou écris via le contact : ton id est mis sur une liste d'exclusion, ta page n'est plus
          affichée et tes scores ne sont plus relevés. Seul cet id est gardé, pour respecter ton choix, et te reconnecter l'enlève de la liste.
        </li>
      </ul>

      <h3>Replays, collections, Discord</h3>
      <ul>
        <li>
          Un replay (.osr) est lu par ton navigateur et reste sur ton appareil, comme les skins que tu utilises, jusqu'à ce que tu l'enlèves de « Mes replays » ou que tu vides
          les données du site. Pour calculer les pp, seuls l'empreinte de la map, le mode, les mods, le résultat de chaque note et le combo sont envoyés, sans être gardés. Ni ton
          pseudo, ni tes mouvements.
        </li>
        <li>
          Ton fichier <code>collection.db</code> ne quitte pas ton appareil. Pour l'export, seuls les ids des maps choisies sont envoyés.
        </li>
        <li>
          Avec le bot Discord, Discord envoie au site ta commande, ta langue, les ids du serveur et du salon, et les informations de ton compte Discord. Le site s'en sert pour
          répondre et ne garde ni tes commandes ni tes messages (il ne voit pas ces derniers). La dernière map montrée dans un salon reste en mémoire, jamais enregistrée.
        </li>
        <li>
          Si tu utilises <code>/link</code> : ton id Discord, l'id et le pseudo osu! que tu as donnés, et les ids des serveurs où tu as utilisé <code>/link</code> (pour{" "}
          <code>/server</code>, le classement de ce serveur) sont conservés. Si tu choisis une langue avec <code>/lang</code>, elle est conservée avec ton id Discord, ou avec
          l'id du serveur si c'est pour tout un serveur. <code>/unlink</code> ou « Supprimer mes données » sur le site efface ce qui est à toi, et deux ans sans utiliser le bot
          effacent tout.
        </li>
      </ul>

      <h3>Images, sons et skins chargés ailleurs</h3>
      <p>
        Les images de maps, les avatars et les extraits audio viennent directement des serveurs d'osu! (ppy.sh), qui voient donc ton adresse IP, comme quand tu visites osu!. Sur la
        page Replay, les skins proposés et leurs images viennent de même d'<Out href="https://ordr.issou.best">o!rdr</Out> (issou.best) ; ils appartiennent à leurs auteurs.
      </p>

      <h3>Avis envoyés</h3>
      <p>
        Le message, le contact si tu en donnes un, la page, la langue et ton pseudo si tu es connecté. Seul l'éditeur peut les lire. Ils sont gardés deux ans au plus.
      </p>

      <h3>Pourquoi le site a le droit de faire tout ça</h3>
      <ul>
        <li>Compte et fonctions liées : pour te rendre le service que tu demandes en te connectant (RGPD, article 6-1-b).</li>
        <li>
          Statistiques, protection contre les robots, avis et scores publics des joueurs : intérêt légitime à faire fonctionner et améliorer un site gratuit, avec le minimum de
          données (article 6-1-f).
        </li>
      </ul>

      <h3>Tes droits</h3>
      <p>
        Tu peux demander l'accès à tes données, leur correction, leur copie ou leur suppression, en limiter l'usage, ou t'y opposer, via le contact ci-dessus. La suppression faite
        depuis ton compte est immédiate ; les sauvegardes de sécurité du serveur, gardées 14 jours, s'effacent ensuite d'elles-mêmes. Tes avis restent, sans ton pseudo.
      </p>
      <p>
        Tu peux aussi saisir la CNIL (<Out href="https://www.cnil.fr">cnil.fr</Out>).
      </p>
    </>
  );
}

function English() {
  return (
    <>
      <h2>Legal notice & privacy</h2>
      <p className="legal-updated">Updated 27 December 2026</p>

      <h3>In short</h3>
      <ul>
        <li>No ads, no tracking, no data sold or rented.</li>
        <li>Signed out, the site does not know who you are and does not keep your IP address.</li>
        <li>You can erase all your data yourself, right away: account menu, "Delete my data".</li>
      </ul>

      <h3>Publisher</h3>
      <p>
        how-much-is-it.com is a free, ad-free personal site run on a non-professional basis by TYROOOO (osu! username). As French law allows (LCEN, article 1-1, II), the
        publisher stays anonymous; their identity has been given to the host. They are also the controller of the data described here.
      </p>
      <p>
        Contact: <Profile label="TYROOOO's osu! profile" /> or the "Feedback" button at the top of the site.
      </p>

      <h3>Host</h3>
      <Host />
      <p>
        Traffic goes through Cloudflare, Inc. (United States), which protects the site, therefore sees your IP address, and tells the visitor's country (
        <Out href="https://www.cloudflare.com/privacypolicy/">its privacy policy</Out>).
      </p>

      <h3>Unofficial site</h3>
      <p>
        Unofficial site, not affiliated with osu! or ppy Pty Ltd. "osu!" is a trademark of ppy Pty Ltd. Maps, images, music and previews belong to their artists and mappers;
        data comes from the public osu! API. PP values are computed with rosu-pp and are estimates.
      </p>
      <p>Rights holders who want content removed can write through the contact above: it will be taken down quickly.</p>

      <h3>Cookies and settings</h3>
      <ul>
        <li>No advertising, tracking or analytics cookies. Signed out, the site sets none (Cloudflare may add a technical one against robots).</li>
        <li>
          If you sign in with osu!: <code>hmi_login</code> protects the sign-in while it happens and <code>hmi_back</code> remembers the page to come back to (10 minutes), <code>hmi_session</code> keeps you signed in (60 days at most,
          removed when you sign out), and <code>hmi_login_error</code> shows the message if the sign-in fails (2 minutes). They are needed for the service, so no consent banner.
        </li>
        <li>
          Your browser keeps your settings: language, volume, player size, replay settings, filters, chosen accuracy and misses, maps and players seen recently, maps drawn by Random, friends' news already seen, maps pinned while signed out. They stay on your
          device and are not used for any statistics.
        </li>
      </ul>

      <h3>Visit statistics</h3>
      <ul>
        <li>Measured by the site itself, no third-party service (no Google Analytics).</li>
        <li>
          Your IP address is never stored. To count a day's visitors, the IP and browser are mixed with a key that changes every day (a one-way hash); yesterday's key is
          deleted, so nobody can be followed from one day to the next.
        </li>
        <li>
          Counted: page views, visit length, country (from Cloudflare), language, device type, browser, system, screen width, the site you came from, maps opened and features
          used. Totals only, by hour or by day. Player pages are counted together: the site does not note which player was looked at.
        </li>
        <li>
          The server keeps no access log. Your IP address stays in memory for a minute or two, ten for feedback, to stop robots that send too many requests, then disappears.
        </li>
        <li>
          To catch breakdowns, the server also counts requests, how long they take and errors, including those of the page: the message and the kind of page, never who met
          them. Kept for three months.
        </li>
      </ul>

      <h3>Signing in with osu!</h3>
      <ul>
        <li>Sign-in goes through osu! (OAuth): the site never sees your password and only asks to read your public profile and your friends list.</li>
        <li>
          Your friends list is used for the Friends tab and your friends' scores on a map. It is read from osu! while you use the site, kept in memory for a while, never saved,
          and shown to you alone. Of your friends, the site only reads what is public: username, avatar, pp and top plays.
          Those top plays are kept on the server under their player's osu! id, a month at most after the last reading, without saying whose friend they are.
        </li>
        <li>
          Kept: your osu! id and username, your public profile and top plays (suggestions, profile card), your pinned or marked maps, your pp and rank read once a day for
          the progress chart (two years at most), and the sign-in tokens osu! provides.
        </li>
        <li>
          Tokens are deleted when you sign out or after 60 days; you can also revoke access at any time in your osu! account settings (OAuth). The rest is kept until you delete
          it, or until two years without a visit.
        </li>
      </ul>

      <h3>Public data of osu! players</h3>
      <ul>
        <li>
          To know what players at your level play, the site reads the top plays of about 21,000 players through the public osu! API, whether or not they use the site: their osu!
          id, the maps in their top, the mods and the pp. No username, no country, no profile. Each reading is replaced by a new one after a week.
        </li>
        <li>
          Player pages and comparisons show what everyone can already see on osu! (username, country, avatar, rank, pp, top plays). They are made on request, kept in memory for a
          few minutes, never saved, and search engines are told not to list them.
        </li>
        <li>
          Don't want to be in there? Sign in and choose "Delete my data", or write through the contact: your id goes on an exclusion list, your page is no longer shown and your
          scores are no longer read. Only that id is kept, to respect your choice, and signing in again takes it off the list.
        </li>
      </ul>

      <h3>Replays, collections, Discord</h3>
      <ul>
        <li>
          A replay (.osr) is read by your browser and stays on your device, like the skins you use, until you remove it from "My replays" or clear the site's data. To work out the
          pp, only the map's fingerprint, the mode, the mods, the result of each note and the combo are sent, and not kept. Neither your username nor your movements.
        </li>
        <li>
          Your <code>collection.db</code> file never leaves your device. For the export, only the ids of the chosen maps are sent.
        </li>
        <li>
          With the Discord bot, Discord sends the site your command, your language, the ids of the server and channel, and your Discord account information. The site uses them to
          answer and keeps neither your commands nor your messages (it cannot see the latter). The last map shown in a channel stays in memory and is never saved.
        </li>
        <li>
          If you use <code>/link</code>: your Discord id, the osu! id and username you gave, and the ids of the servers where you used <code>/link</code> (for{" "}
          <code>/server</code>, that server's ranking) are kept. If you pick a language with <code>/lang</code>, it is kept with your Discord id, or with the server's id when it
          is for a whole server. <code>/unlink</code> or "Delete my data" on the site erases what is yours, and two years without using the bot erase everything.
        </li>
      </ul>

      <h3>Pictures, sounds and skins loaded from elsewhere</h3>
      <p>
        Map pictures, avatars and audio previews come straight from osu!'s servers (ppy.sh), which therefore see your IP address, as when you visit osu!. On the Replay page, the
        skins offered and their pictures come from <Out href="https://ordr.issou.best">o!rdr</Out> (issou.best) in the same way; they belong to their authors.
      </p>

      <h3>Feedback</h3>
      <p>
        The message, your contact if you give one, the page, the language and your username if signed in. Only the publisher can read it. It is kept two years at most.
      </p>

      <h3>Why the site is allowed to do this</h3>
      <ul>
        <li>Account and its features: to provide the service you ask for by signing in (GDPR, article 6(1)(b)).</li>
        <li>
          Statistics, protection against robots, feedback and players' public scores: legitimate interest in running and improving a free site, with as little data as possible
          (article 6(1)(f)).
        </li>
      </ul>

      <h3>Your rights</h3>
      <p>
        You can ask for access to your data, its correction, a copy or its deletion, limit its use, or object to it, through the contact above. Deleting from your account is
        immediate; the server's safety backups, kept 14 days, then expire on their own. Your feedback messages stay, without your username.
      </p>
      <p>
        You can also complain to the French data protection authority (<Out href="https://www.cnil.fr">cnil.fr</Out>).
      </p>
    </>
  );
}
