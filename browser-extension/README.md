# Labby Companion (Chromium-Erweiterung) · Prototyp 0.4.7

Browser-Erweiterung (Manifest V3) für Chrome, Edge, Brave, Vivaldi & Co. Erstes Modul: **IP-Suche**, gleiche Logik wie die IP-Ansicht in Labby 1.0.14.

## Installieren (Entwicklermodus)
1. `chrome://extensions` öffnen, **Entwicklermodus** einschalten.
2. **Entpackte Erweiterung laden** und diesen Ordner wählen.
3. Die Einstellungen öffnen sich: Labby-URL (z. B. `http://192.168.1.10:8080`) und einen Agent-API-Key eintragen.
   Key in Labby unter *Config › Agent API* anlegen. Scope `inventory:read` ist Pflicht, `ping:run` optional (Ping-Knopf).

## Aktualisieren
Neue ZIP über den Erweiterungsordner entpacken (Dateien ersetzen), dann in den Einstellungen auf **Reload extension** klicken.

## Funktionen (Modul IP-Suche)
- Popup (Toolbar-Icon oder **Alt+Shift+L**): Suche nach IP, Hostname, Port, „port 2“, „10 Gbit“, gruppiert nach Subnetz, numerisch sortiert.
- Klick auf eine Zeile kopiert die IP, ↗ öffnet Web-URL bzw. `ip:port`, ◉ pingt über Labby.
- Pro Subnetz: belegt/gesamt und die nächsten freien IPs (Netz-, Broadcast- und Gateway-Adresse ausgenommen).
- Volle IPv4 eingeben: Karte „ist frei / belegt von … / Gateway / in keinem Netz“.
- Rechtsklick auf markierten Text: **Look up in Labby**.
- Adressleiste: `labby` + Leertaste + Suchbegriff.
- Status-Punkt aus `agentStatus`, falls ein Agent Status meldet.

## Modul Credentials (Passwort-Safe)
- Der Tab erscheint nur, wenn der Key `credentials:read` hat (Labby liefert dann die Zugangsdaten mit).
- Suche nach Name, IP, Benutzer, Notiz. Passwort verdeckt, Auge zum Anzeigen, Kopieren ohne Anzeige im Hinweis.
- Mit `inventory:write` + `credentials:write` zusätzlich: Hinzufügen, Bearbeiten (Passwort oder SSH-Key, Passphrase, Notiz, CLI/Web), Passwort-Generator, Entfernen mit Bestätigung.
- Ohne Schreibrechte bleibt der Tab automatisch „read only“.
- Speichern liest direkt vorher den aktuellen Stand und ändert nur diese eine Ressource (Agent API `PUT /api/agent/inventory`).
- Zugangsdaten werden nur im Popup-Speicher gehalten, nie im Browser gespeichert.

## Theme
Die Erweiterung übernimmt automatisch das Theme, das in deiner Labby-Instanz aktiv ist (alle eingebauten und eigene Themes). Ein kleines Content-Script läuft nur auf der eingetragenen Labby-URL, liest dort die Theme-Farben und meldet Änderungen sofort. Bis Labby einmal in diesem Browser geöffnet wurde, gilt das helle Standard-Theme.

## Architektur
```
manifest.json            MV3, nur storage + contextMenus; Host-Zugriff wird nur für die eingetragene Labby-URL angefragt
src/background.js        Service Worker: verteilt Kontextmenü und Omnibox an die Module
src/core/settings.js     URL, Key, Theme, deaktivierte Module (chrome.storage.local, kein Sync)
src/core/labby-client.js Agent-API-Client (Bearer-Key), Inventar-Cache 60 s in chrome.storage.session, ohne Credentials
src/core/ip-utils.js     IP-Helfer, 1:1 aus app/script.js portiert (+ freie IPs)
src/modules/registry.js  Liste der Module = Erweiterungspunkt
src/modules/ip-search/   module.js (Metadaten, Kontextmenü, Omnibox) + popup.js (Ansicht)
src/modules/credentials/ Passwort-Safe; module.available() blendet den Tab ohne credentials:read aus
src/ui/select.js         Labby-Dropdown-Menü (aus Labby portiert)
src/content/labby-theme.js  Theme-Sync, nur auf der Labby-URL registriert
src/popup/  src/options/ src/ui/  Oberfläche im Labby-Stil (hell/dunkel)
```

### Neues Modul hinzufügen
1. Ordner `src/modules/<name>/` mit `module.js` anlegen (Vorlage: `ip-search`).
2. In `src/modules/registry.js` importieren und in `MODULES` eintragen.
3. Fertig: Tab im Popup, Schalter in den Einstellungen, optional Kontextmenü/Omnibox.

Ideen für weitere Module: Ressource zur aktuellen Seite erkennen (Tab-URL ↔ webUrl), Live-Status-Übersicht, Schnellzugriff auf Apps, Command-Snippets kopieren, Rack-Suche, Ressource aus aktueller Seite anlegen (`inventory:write`).

## Sicherheit
- Nur die scoped Agent API wird verwendet, nicht das offene `/api/data`.
- Der Key liegt nur lokal im Browserprofil; Inventar-Cache nur im Arbeitsspeicher, ohne Zugangsdaten.
- Seiteninhalte werden nie mit `innerHTML` gebaut.
