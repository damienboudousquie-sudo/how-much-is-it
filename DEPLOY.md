# Mettre « how much is it ? » sur un VPS Netcup

Compte environ 30 minutes. À la fin, le site tourne sur ton propre serveur, en HTTPS, derrière Cloudflare (gratuit). Render peut rester en place en parallèle.

## Ce qu'il te faut

- Un VPS Netcup (VPS 1000 conseillé) avec **Debian 12** ou **Debian 13**.
- Un nom de domaine (par exemple un `.eu` ou un `.fr`).
- Un compte Cloudflare gratuit : https://dash.cloudflare.com/sign-up

## Installation express (une seule commande)

Connecte-toi au serveur (`ssh root@TON_IP`), puis :

```bash
curl -fsSL https://raw.githubusercontent.com/damienboudousquie-sudo/how-much-is-it/master/deploy/install.sh | sh -s -- tondomaine.eu
```

Sans domaine pour l'instant, enlève `-- tondomaine.eu` : le site répond sur `http://TON_IP`. Relance la même commande avec le domaine quand il est prêt. Le détail des étapes suit, pour comprendre ou faire à la main.

## 1. Commander le VPS

1. Va sur https://www.netcup.com/en/server/vps et prends le **VPS 1000** (4 vCPU, 8 Go de RAM). L'emplacement Nuremberg ou Vienne est le plus proche de la France.
2. Choisis l'image **Debian 12 (ou 13) minimal**.
3. Netcup t'envoie par e-mail l'**adresse IP** et le **mot de passe root**. Les accès sont aussi dans le Server Control Panel (SCP) : https://www.servercontrolpanel.de

## 2. Se connecter au serveur depuis Windows

Ouvre **Terminal** (ou PowerShell) :

```powershell
ssh root@TON_IP
```

Réponds `yes` la première fois, puis colle le mot de passe root (rien ne s'affiche pendant la saisie, c'est normal).

Change tout de suite ce mot de passe :

```bash
passwd
```

## 3. Installer Docker et le pare-feu

Copie-colle ce bloc d'un coup :

```bash
apt update && apt upgrade -y
apt install -y git curl ufw
curl -fsSL https://get.docker.com | sh
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
```

Vérifie que Docker fonctionne : `docker compose version` doit afficher une version.

## 4. Récupérer le projet

Le dépôt GitHub est public, aucun mot de passe n'est donc nécessaire :

```bash
cd /opt
git clone https://github.com/damienboudousquie-sudo/how-much-is-it.git
cd how-much-is-it
```

Crée le fichier de réglages (remplace `tondomaine.eu` par ton vrai domaine) :

```bash
cat > .env <<'EOF'
SITE_ADDRESS=tondomaine.eu, www.tondomaine.eu
# Facultatif : clés de l'API osu! si tu en as
# OSU_CLIENT_ID=
# OSU_CLIENT_SECRET=
EOF
```

## 5. Brancher le domaine sur Cloudflare

1. Dans Cloudflare, clique sur **Add a domain**, entre ton domaine et choisis l'offre **Free**.
2. Cloudflare te donne **2 serveurs de noms** (du type `xxx.ns.cloudflare.com`). Va chez ton registraire et remplace ses serveurs de noms par ces deux-là (5 minutes à quelques heures).
3. Dans **DNS → Records**, ajoute :
   - Type `A`, nom `@`, contenu `TON_IP`, nuage **orange** (proxied).
   - Type `A`, nom `www`, contenu `TON_IP`, nuage **orange**.
4. Dans **SSL/TLS → Overview**, choisis le mode **Full (strict)**.
5. Laisse **Always Use HTTPS** désactivé (SSL/TLS → Edge Certificates) : Caddy redirige déjà vers HTTPS, et Let's Encrypt doit pouvoir vérifier le domaine en HTTP.

## 6. Le certificat HTTPS

Rien à faire : Caddy obtient tout seul un certificat Let's Encrypt gratuit pour ton domaine au premier lancement, et le renouvelle. (Si tu préfères le certificat d'origine Cloudflare, voir `deploy/Caddyfile.origin`.)

## 7. Lancer le site

```bash
docker compose up -d --build
```

Le premier lancement prend 2 à 4 minutes (installation et build). Ensuite :

```bash
docker compose ps          # les deux services doivent être "running"
docker compose logs -f app # les logs du site (Ctrl+C pour quitter)
```

Ouvre `https://tondomaine.eu` : c'est en ligne.

## Mettre à jour le site

Après chaque push sur GitHub :

```bash
cd /opt/how-much-is-it
./deploy/update.sh
```

## Analyse complète du catalogue

Au démarrage, le serveur lit en tâche de fond **toutes** les maps ranked osu! (environ 150 000 difficultés), en laissant la priorité aux recherches. Il retient où il en est, même après un redémarrage, et refait un passage chaque jour pour les nouvelles maps classées.

- Suivre l'avancement : `https://tondomaine.eu/api/scan` (`known` = maps analysées, `catalogue` = total, `toReadAgain` = maps à relire après un changement dans la mesure des types).
- Quand `finishedAt` est rempli, télécharge `https://tondomaine.eu/api/patterns-seed.json.gz` et range-le dans `data/patterns-seed.json.gz` du projet (puis push sur GitHub). Tout nouveau serveur connaîtra alors le type de chaque map dès le démarrage.
- Réglages facultatifs dans `.env` : `ANALYSIS_CONCURRENCY=16` (téléchargements en parallèle), `FULL_SCAN=0` pour couper l'analyse complète.

## Connexion avec osu!

1. Sur osu! : **Paramètres du compte → OAuth → Nouvelle application OAuth**.
   - Nom : `how much is it ?`
   - Callback URL : `https://how-much-is-it.com/api/auth/callback`
2. osu! affiche un **Client ID** (un nombre) et un **Client Secret**. Sur le serveur :
   ```bash
   cd /opt/how-much-is-it
   nano .env
   ```
   Ajoute ces deux lignes avec tes valeurs, puis enregistre (`Ctrl+O`, `Entrée`, `Ctrl+X`) :
   ```
   OSU_CLIENT_ID=123456
   OSU_CLIENT_SECRET=ton_secret
   ```
3. `docker compose up -d` pour relancer avec la clé. Le bouton « Se connecter avec osu! » apparaît en haut du site.

La même clé sert aussi à la recherche par nom, qui passe alors par l'API officielle d'osu! (plus fiable que les miroirs).

## Bot Discord (facultatif)

Le bot tourne dans le site : rien d'autre à installer. Tant que les clés ne sont pas dans `.env`, il reste éteint. 32 commandes. Il parle anglais ; `/lang` change sa langue, pour soi, ou pour tout un serveur avec l'option `server` (il faut pouvoir gérer le serveur) :

- **Scores** : `/recent`, `/top`, `/score`, `/leaderboard`, `/nochoke`, `/firsts`, `/pinned`
- **Joueurs** : `/profile`, `/card`, `/compare`, `/graph`, `/mostplayed`, `/whatif`, `/rank`, `/bws`, `/ranking`, `/server`, `/avatar`
- **Maps et pp** : `/map`, `/pp`, `/farm`, `/recommend`, `/popular`, `/search`, `/attributes`
- **Compte et jeux** : `/link`, `/unlink`, `/lang`, `/matchcost`, `/higherlower`, `/roll`, `/help`

`/link` retient ton compte osu! : ensuite `/recent`, `/top` et les autres marchent sans écrire de pseudo. À chaque démarrage, le site déclare à Discord les commandes et les emojis (étoiles, mods, notes) qui ont changé ; la première fois, les emojis prennent une minute environ.

1. Va sur https://discord.com/developers/applications, **New Application**, nom `how much is it ?`.
2. Page **General Information** : copie **Application ID** et **Public Key**.
3. Page **Bot** : **Reset Token**, puis copie le token. Il ne s'affiche qu'une fois. Ne le donne à personne.
4. Page **Installation** : coche **User Install** et **Guild Install**, et laisse **Discord Provided Link**.
5. Sur le serveur :
   ```bash
   cd /opt/how-much-is-it
   nano .env
   ```
   Ajoute ces trois lignes avec tes valeurs, puis enregistre (`Ctrl+O`, `Entrée`, `Ctrl+X`) :
   ```
   DISCORD_APP_ID=
   DISCORD_PUBLIC_KEY=
   DISCORD_BOT_TOKEN=
   ```
6. `docker compose up -d`, puis `docker compose logs app | grep -i discord` : tu dois lire `Discord commands declared.` puis `Discord emojis ready`.
7. Retourne sur **General Information** et mets `https://how-much-is-it.com/api/discord` dans **Interactions Endpoint URL**, puis **Save Changes**. Discord vérifie l'adresse tout de suite : si elle est refusée, la Public Key du `.env` n'est pas la bonne.

Pour `/map`, `/pp`, `/score` et `/leaderboard`, un titre suffit : le bot propose les maps qui portent ce nom, avec le mapper et la difficulté.

### Faire vérifier le bot

Discord le demande à partir de 100 serveurs. Dans https://discord.com/developers/applications :

1. Active la double authentification de ton compte Discord (application Discord, **Paramètres** → **Mon compte**) : sans elle, pas d'équipe. Ouvre ensuite directement https://discord.com/developers/teams → **New Team**, donne un nom.
2. Ouvre l'application, page **General Information**, tout en bas : **Transfer App to Team**. C'est définitif : l'application reste ensuite dans une équipe. Les clés du `.env` ne changent pas.
3. Même page : **Terms of Service URL** = `https://how-much-is-it.com/terms`, **Privacy Policy URL** = `https://how-much-is-it.com/privacy`, puis **Save Changes**.
4. Page **App Verification** : les trois points sont cochés, la suite (pièce d'identité du propriétaire de l'équipe) se fait avec Discord.

Le lien « Ajouter le bot Discord » apparaît en bas du site. Si un token a fuité : **Reset Token**, remplace la ligne dans `.env`, `docker compose up -d`.

## Google et les autres moteurs

Chaque map connue a sa page (`/b/123`), et le site en donne la liste dans `https://how-much-is-it.com/sitemap.xml`. Pour que Google la lise vite : https://search.google.com/search-console, ajoute le site, puis **Sitemaps** et `sitemap.xml`.

## Un joueur ne veut pas être sur le site

Il peut le faire seul (se connecter, menu du compte, **Supprimer mes données**). S'il t'écrit, prends son id osu! (le nombre dans l'adresse de son profil) :

```bash
cd /opt/how-much-is-it
docker compose stop app
docker compose run --rm --no-deps app node -e 'const f="cache/opted-out.json",fs=require("fs");const s=new Set(fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):[]);s.add(Number(process.argv[1]));fs.writeFileSync(f,JSON.stringify([...s]))' ID_OSU
docker compose start app
```

## Sauvegardes et surveillance

`install.sh` et `update.sh` installent deux tâches automatiques (`deploy/setup-jobs.sh`) :

- **Sauvegarde chaque nuit à 4 h 17** des types de maps, des comptes et des marques, dans `/opt/how-much-is-it-backups` (14 jours gardés). Lancer à la main : `sh /opt/how-much-is-it/deploy/backup.sh`.
- **Surveillance toutes les 5 minutes** : si le site ne répond plus deux fois de suite, il est relancé. Journal : `/var/log/how-much-is-it-watchdog.log`.
- **Alerte par mail si le site tombe** : crée un compte gratuit sur https://uptimerobot.com, puis *Add New Monitor* → type **HTTP(s)**, URL `https://how-much-is-it.com/api/health`, intervalle 5 minutes. Tu reçois un mail à chaque panne et à chaque retour.

Restaurer une sauvegarde :
```bash
cd /opt/how-much-is-it
docker compose stop app
VOLUME=$(docker volume ls -q --filter label=com.docker.compose.volume=app-cache)
docker run --rm -v "$VOLUME":/data -v /opt/how-much-is-it-backups:/backup alpine:3 tar xzf /backup/how-much-is-it-AAAA-MM-JJ.tar.gz -C /data
docker compose start app
```

Les connexions des joueurs ne sont pas dans la sauvegarde : après une restauration, ils se reconnectent avec osu!.

## Sécurité du serveur

Le site se protège déjà seul : il tourne sans les droits root, ne peut écrire que dans son cache, limite chaque visiteur, chiffre les jetons osu! et garde les sauvegardes lisibles par root uniquement. Reste ce qui se règle sur le serveur, une fois :

1. **Mises à jour automatiques de Debian** : `apt install -y unattended-upgrades && dpkg-reconfigure -plow unattended-upgrades`, réponds *Oui*.
2. **Connexion par clé plutôt que par mot de passe.** Sur ton PC : `ssh-keygen -t ed25519`, puis copie la clé (`type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh root@TON_IP "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"`). Vérifie que `ssh root@TON_IP` ne demande plus le mot de passe **avant** de le couper : `echo "PasswordAuthentication no" > /etc/ssh/sshd_config.d/no-password.conf && systemctl restart ssh`.
3. **`.env` lisible par root seul** : `chmod 600 /opt/how-much-is-it/.env`.
4. **Double authentification** sur GitHub, Cloudflare, Netcup, osu! et Discord : qui prend un de ces comptes prend le site.

## Bon à savoir

- **Cache** : les analyses de maps et les plages de PP sont gardées dans un volume Docker. Elles survivent aux redémarrages et aux mises à jour, donc le site devient plus rapide au fil du temps.
- **Redémarrage automatique** : si le serveur reboot, Docker relance tout seul le site.
- **Sauvegarde** : active les snapshots dans le SCP Netcup avant une grosse mise à jour.
- **Problème de certificat (erreur 526)** : regarde `docker compose logs caddy`. Le plus souvent, les serveurs de noms ne pointent pas encore vers Cloudflare, ou « Always Use HTTPS » est activé. Corrige puis lance `docker compose restart caddy`.
- **Erreur 521/522** : le serveur ne répond pas ; vérifie `docker compose ps` et `ufw status`.
- **Couper Render** : quand le nouveau site fonctionne, tu peux supprimer le service sur Render ou le laisser comme secours.
