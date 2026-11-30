# Atlas Markers (Foundry VTT)

Markiert Orte, Gebiete und Beschriftungen auf Karten. Alle Spieler sehen sie sofort.

## Funktionen

**Spielleitung** (Szenensteuerung → *Kartenmarker*):

| Werkzeug | Bedienung |
|---|---|
| Auswählen / Verschieben | Marker anklicken → bearbeiten · ziehen → verschieben (Gebiete werden komplett verschoben) |
| Ort (Pin) | Auf die Karte klicken → Name, Symbol, Farbe, Beschreibung, Journal |
| Gebiet (Polygon) | Punkte klicken · Doppelklick / Enter / Klick auf den ersten Punkt schließt · Rechtsklick / Backspace entfernt den letzten Punkt · Esc bricht ab |
| Beschriftung | Auf die Karte klicken → freier Text mit Größe, Farbe, Drehung (z. B. für Flüsse oder Gebirge) |
| Markerliste | Alle Marker der Szene, durchsuchbar; Klick schwenkt hin und pingt |

- Gebiete und Beschriftungen fangen nur im Auswahl-Werkzeug Klicks ab. Mit den Zeichen-Werkzeugen kannst du direkt auf ein Gebiet klicken, um dort etwas zu setzen.
- Neue Marker übernehmen den zuletzt benutzten Stil des gleichen Typs.
- Journal oder Journalseite in das Feld *Verknüpftes Journal* ziehen.

**Entdeckung:** Jeder Marker hat einen Wissensstand:

| Stand | Spieler sehen |
|---|---|
| Unbekannt | nichts |
| Gerücht | nur den Gerücht-Titel und -Text, gestrichelt und kursiv. Pins optional als Kreis um eine ungefähre Lage statt am echten Ort |
| Bekannt | den normalen Marker |
| Besucht | den Marker mit grünem Häkchen |

- Rechtsklick auf einen Marker (als GM, auf jeder Ebene) öffnet das Schnellmenü zum Aufdecken. In der Markerliste geht das über das Status-Symbol.
- Wird ein Ort zum Gerücht oder bekannt, sehen alle ein Banner („Neuer Ort entdeckt“), und der Marker erscheint mit Animation. Kamera-Schwenk und Chat-Eintrag lassen sich in den Moduleinstellungen zuschalten.
- In den Einstellungen legst du fest, mit welchem Stand neue Marker entstehen. „Unbekannt“ eignet sich, um eine Karte vorzubereiten.

**Spieler**
- Sehen alle sichtbaren Pins, Gebiete und Beschriftungen auf jeder Ebene.
- Hover über einen Pin zeigt den Namen. Ein Klick öffnet Beschreibung und Journal-Link (nur wenn sie das Journal sehen dürfen).
- Gebiete und Beschriftungen sind anklickbar, wenn die Ebene *Kartenmarker* aktiv ist. So blockieren sie sonst keine Token.
- Markerliste über die Szenensteuerung.

## Installation

In Foundry unter *Add-on-Module → Modul installieren* diese Manifest-URL einfügen:

```
https://github.com/ragnaykja/foundry-atlas/releases/latest/download/module.json
```

## Installation (Entwicklung)

Den Ordner in das `modules`-Verzeichnis der Foundry-Daten verlinken. Der Ordnername muss der Modul-ID entsprechen:

```bash
ln -s /pfad/zu/foundry-atlas "$HOME/Library/Application Support/FoundryVTT/Data/modules/atlas-markers"
```

Danach im Spiel unter *Module verwalten* aktivieren.

## Release erstellen

```bash
tools/release.sh patch            # 0.1.0 → 0.1.1
tools/release.sh minor -n "Neu: …" # 0.1.0 → 0.2.0 mit eigenen Release-Notes
tools/release.sh 1.0.0 --dry-run  # nur prüfen, nichts veröffentlichen
```

Das Skript prüft zuerst, dass der Arbeitsstand sauber ist und dass nur die GitHub-noreply-Adresse in Commits und Dateien vorkommt. Dann setzt es Version und Download-Link, taggt, pusht, baut `module.zip` und legt das GitHub-Release an. Ohne `-n` werden die Commit-Titel seit dem letzten Release als Notes genutzt.

## Technik

- Gespeichert wird in `scene.flags.atlas-markers.markers` (Objekt nach ID). Änderungen synchronisieren über `updateScene`.
- Eigene `InteractionLayer` in der Gruppe `interface`.
- Kompatibel mit Foundry v12 und v13 (Scene-Controls in beiden Formaten).
- Hinweis: Flags werden an alle Clients übertragen. Versteckte Marker werden Spielern nicht angezeigt, sind aber technisch im Szenen-Datensatz lesbar.
