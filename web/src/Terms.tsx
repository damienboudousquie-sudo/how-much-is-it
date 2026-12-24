import { CREATOR_PROFILE } from "./Feedback";
import { useI18n } from "./i18n";
import { LEGAL_PATH } from "./route";

/** Terms of use of the site and of its Discord bot. French for French, English for every other language. */
export function TermsPage() {
  const { lang } = useI18n();
  return <section className="panel legal-page">{lang === "fr" ? <French /> : <English />}</section>;
}

function French() {
  return (
    <>
      <h2>Conditions d'utilisation</h2>
      <p className="legal-updated">Mis à jour le 24 décembre 2026</p>
      <p>Ces conditions valent pour le site how-much-is-it.com et pour son bot Discord « how much is it ? ». En les utilisant, tu les acceptes.</p>

      <h3>Le service</h3>
      <ul>
        <li>Le site et le bot sont gratuits et sans publicité. Ils calculent des pp, proposent des maps et montrent des scores osu! publics.</li>
        <li>Les valeurs de pp sont des estimations. osu! peut donner une valeur différente, et c'est la sienne qui compte.</li>
        <li>Le service est fourni tel quel : il peut changer, être interrompu ou s'arrêter sans préavis.</li>
      </ul>

      <h3>Le bot Discord</h3>
      <ul>
        <li>Il peut être ajouté à un serveur par toute personne qui y a la permission « Gérer le serveur », ou à son propre compte. Il ne lit pas les messages : il répond seulement aux commandes.</li>
        <li>Tu dois avoir l'âge demandé par Discord dans ton pays (13 ans au moins) et respecter les conditions d'utilisation de Discord.</li>
        <li>
          Avec <code>/link</code>, relie seulement un compte osu! qui est à toi. <code>/unlink</code> le retire à tout moment.
        </li>
        <li>Pour arrêter de l'utiliser, retire-le de ton serveur ou de tes applications autorisées.</li>
      </ul>

      <h3>Ce qui n'est pas permis</h3>
      <ul>
        <li>Envoyer des requêtes en masse, contourner les limites ou chercher à perturber le service.</li>
        <li>Se faire passer pour un autre joueur, ou se servir du service pour harceler quelqu'un.</li>
        <li>Copier les données du site en masse ou les revendre.</li>
      </ul>
      <p>En cas d'abus, l'accès au site ou au bot peut être bloqué.</p>

      <h3>Contenus des autres</h3>
      <p>
        Site et bot non officiels, sans lien avec osu!, ppy Pty Ltd ni Discord Inc. Les maps, images, musiques et skins appartiennent à leurs auteurs ; un contenu peut être retiré
        sur simple demande.
      </p>

      <h3>Responsabilité</h3>
      <p>
        L'éditeur fait de son mieux mais ne garantit ni l'exactitude des calculs, ni la disponibilité du service, et ne peut être tenu responsable d'un dommage indirect lié à son
        utilisation. Rien ici ne retire les droits que la loi te donne.
      </p>

      <h3>Tes données</h3>
      <p>
        Ce qui est conservé, pourquoi, et comment l'effacer : <a href={LEGAL_PATH}>mentions légales et confidentialité</a>.
      </p>

      <h3>Changements, droit et contact</h3>
      <p>
        Ces conditions peuvent évoluer ; la date en haut de la page dit quand. Le droit français s'applique. Contact :{" "}
        <a href={CREATOR_PROFILE} target="_blank" rel="noreferrer">
          profil osu! de TYROOOO
        </a>{" "}
        ou le bouton « Avis » en haut du site.
      </p>
    </>
  );
}

function English() {
  return (
    <>
      <h2>Terms of use</h2>
      <p className="legal-updated">Updated 24 December 2026</p>
      <p>These terms cover the website how-much-is-it.com and its Discord bot "how much is it ?". By using them, you accept these terms.</p>

      <h3>The service</h3>
      <ul>
        <li>The site and the bot are free and carry no ads. They work out pp, suggest maps and show public osu! scores.</li>
        <li>The pp values are estimates. osu! may give a different value, and osu!'s own is the one that counts.</li>
        <li>The service is provided as is: it may change, be interrupted or stop without notice.</li>
      </ul>

      <h3>The Discord bot</h3>
      <ul>
        <li>Anyone with the "Manage Server" permission can add it to a server, and anyone can add it to their own account. It does not read messages: it only answers commands.</li>
        <li>You must be old enough to use Discord in your country (at least 13) and follow Discord's Terms of Service.</li>
        <li>
          With <code>/link</code>, only link an osu! account that is yours. <code>/unlink</code> removes it at any time.
        </li>
        <li>To stop using it, remove it from your server or from your authorized apps.</li>
      </ul>

      <h3>What is not allowed</h3>
      <ul>
        <li>Sending requests in bulk, working around the limits, or trying to disrupt the service.</li>
        <li>Pretending to be another player, or using the service to harass someone.</li>
        <li>Copying the site's data in bulk, or reselling it.</li>
      </ul>
      <p>Access to the site or the bot may be blocked in case of abuse.</p>

      <h3>Other people's work</h3>
      <p>
        Unofficial site and bot, not affiliated with osu!, ppy Pty Ltd or Discord Inc. Maps, pictures, music and skins belong to their authors; content can be removed on request.
      </p>

      <h3>Liability</h3>
      <p>
        The publisher does their best but guarantees neither the accuracy of the results nor the availability of the service, and cannot be held liable for indirect damage linked to
        its use. Nothing here takes away the rights the law gives you.
      </p>

      <h3>Your data</h3>
      <p>
        What is kept, why, and how to erase it: <a href={LEGAL_PATH}>legal notice and privacy</a>.
      </p>

      <h3>Changes, law and contact</h3>
      <p>
        These terms may change; the date at the top says when. French law applies. Contact:{" "}
        <a href={CREATOR_PROFILE} target="_blank" rel="noreferrer">
          TYROOOO's osu! profile
        </a>{" "}
        or the "Feedback" button at the top of the site.
      </p>
    </>
  );
}
