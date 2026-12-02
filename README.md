# Atlas Markers (Foundry VTT)

Markiert Orte, Gebiete und Beschriftungen auf Karten. Alle Spieler sehen sie sofort.

## Funktionen

**Werkzeuge der Spielleitung** (Szenensteuerung → *Kartenmarker*):

| Werkzeug | Bedienung |
|---|---|
| Auswählen / Verschieben | Marker anklicken → bearbeiten · ziehen → verschieben |
| Ort (Pin) | Auf die Karte klicken → Name, Symbol, Form, Abzeichen, Beschreibung, Verknüpfungen |
| Gebiet (Polygon) | Punkte klicken · Doppelklick / Enter / Klick auf den ersten Punkt schließt |
| Route | Punkte klicken · Doppelklick / Enter beendet · zeigt Entfernung und Reisezeit |
| Beschriftung | Klick → gerader Text mit Schriftart, Banner, Drehung |
| Bogen-Beschriftung | Linie klicken → Text folgt der Linie (Flüsse, Gebirgsketten) |
| Legende & Markerliste | Kategorien ein-/ausblenden, suchen, Klick schwenkt hin |

Beim Zeichnen gilt: Rechtsklick / Backspace entfernt den letzten Punkt, Esc bricht ab.

**Punkte nachträglich bearbeiten** (Routen, Gebiete, Bogen-Beschriftungen) im Auswahl-Werkzeug: Ein Klick wählt die Form aus und zeigt Griffpunkte. Punkte ziehen verschiebt sie, ein „+“ auf einer Kante ziehen fügt einen Punkt ein, Rechtsklick auf einen Punkt löscht ihn. Ein erneuter Klick auf die Form öffnet die Einstellungen, ein Klick auf die leere Karte hebt die Auswahl auf. Mit den Zeichen-Werkzeugen kannst du direkt auf Gebiete klicken, um dort etwas zu setzen.

### Kartografen-Optik
- **Symbolsatz:** 44 einheitliche Symbole (Burg, Stadt, Taverne, Hafen, Höhle, Drache …) oder ein eigenes Bild.
- **Formen:** Kreis, Stecknadel, Wappenschild, Raute, Quadrat oder nur Symbol.
- **Abzeichen:** Auftrag (!), Gefahr, Handel, Info, Besonders. Bei offenen Aufträgen erscheint das „!“ automatisch.
- **Gebietsstile:** Territorium mit weichem Rand, schraffiert, gestrichelte Grenze oder Fläche.
- **Beschriftungen:** jede Foundry-Schriftart, Zeichenabstand, Banner-Stil, Text entlang einer Kurve.
- **Detailstufen:** Stufe 1 (Reiche) ist immer sichtbar, Stufe 2–4 erscheinen erst beim Hineinzoomen. In der Kartenmarker-Ebene sieht die Spielleitung immer alles.
- **Legende:** Kategorien (z. B. „Königreich Arden“, „Tavernen“) erscheinen in der Legende. Jeder Spieler kann sie für sich ein- und ausblenden.

### Marker als Knotenpunkt
- **Hover-Karte** mit Bild, Kurztext, offenen Aufträgen, Personen und verknüpfter Szene.
- **Szene verknüpfen:** Im Info-Fenster „Szene ansehen“ oder (GM) „Für alle aktivieren“, z. B. von der Regionskarte direkt in die Stadtkarte.
- **Personen vor Ort:** Akteure in den Marker ziehen. Spieler sehen nur Akteure, auf die sie Zugriff haben.
- **Aufträge:** offen / erledigt / gescheitert, optional geheim.
- **Routen** mit Entfernung aus dem Szenenraster und Reisezeit (Strecke pro Tag in den Einstellungen).
- **Spieler-Notizen:** Spieler setzen eigene Pins, privat oder für die Gruppe, und können sie verschieben. Gespeichert wird über eine Spielleitung, die online ist.

### Entdeckung
Jeder Marker hat einen Wissensstand:

| Stand | Spieler sehen |
|---|---|
| Unbekannt | nichts |
| Gerücht | nur Gerücht-Titel und -Text, gestrichelt und kursiv. Pins optional als Kreis um eine ungefähre Lage |
| Bekannt | den normalen Marker |
| Besucht | den Marker mit grünem Häkchen |

- **Wolken über Gebieten:** Mit der Option „Wolken, solange unbekannt“ (Tab *Entdeckung*) sehen Spieler ein unbekanntes Gebiet unter einer Wolkendecke. Bei „Gerücht“ lichten sich die Wolken, beim Aufdecken ziehen sie für alle sichtbar ab.
- **Wolkennebel:** Ein Kriegsnebel aus Wolken über der ganzen Karte. Mit dem Pinsel „Wolken wegwischen“ legst du Teile frei (die Wolken wehen davon), mit „Wolken malen“ deckst du wieder zu. Solange ein Pinsel aktiv ist, zeigt ein kleines Fenster Pinselgröße, Rückgängig sowie Alles bedecken/freigeben; `[` / `]` ändern die Größe, `Strg+Z` nimmt den letzten Strich zurück. Der Knopf „Wolkennebel“ bedeckt alles oder lässt alle Wolken abziehen. Die Wolken liegen über Tokens, Markern und Notizen; Marker unter Wolken reagieren für Spieler nicht und fehlen in ihrer Markerliste, bis die Stelle freigelegt ist.
- **Hexfeld-Pinsel:** Im Pinsel-Fenster lässt sich zwischen freiem Pinsel und Hexfeldern (bzw. Feldern bei quadratischem Raster) umschalten. Dann deckt ein Klick genau ein Feld auf oder zu, Ziehen erfasst mehrere Felder – ideal für Hexcrawls.
- **Erkunden durch Bewegung:** Mit „Erkunden: Sichtweite“ (pro Szene, im Wolkennebel- und im Pinsel-Fenster) ziehen die Wolken entlang des Wegs von Spieler-Tokens automatisch ab, auch beim Platzieren eines Tokens. In den Token-Einstellungen (Reiter Sicht) bekommt ein Token eine eigene „Aufdeckungs-Reichweite“ – damit erkundet z. B. ein Gruppen-Token, egal wem er gehört; 0 schaltet es für einen Token ab.
- **GM-Sicht:** Der Umschalter mit dem Auge macht Gebietswolken und Wolkennebel für den GM durchscheinend (Deckkraft als eine Welt-Einstellung in den Moduleinstellungen, gleich für alle GMs); ausgeschaltet sieht der GM genau die Spielersicht. Der Schalter gilt auch beim Malen mit dem Nebel-Pinsel. Spieler sehen die Wolken immer voll deckend.
- **Wolkenfarbe:** Die Wolken übernehmen beim Laden einer Szene einen leichten Farbstich aus dem Kartenbild, damit sie zur Karte passen.
- **Wolkenschatten:** Gebietswolken und Wolkennebel werfen einen weichen Schatten schräg nach rechts unten auf die Karte. An freigelegten Stellen wirken die Wolken dadurch, als würden sie über der Karte schweben.
- **Gipfel über den Wolken:** Mit dem Berg-Werkzeug umrandest du einen Gipfel auf dem Kartenbild. Liegen Wolken darunter, ragt genau dieses Stück Karte aus der Wolkendecke heraus – Spitze und Flanken scharf, der Fuß löst sich wolkig auf, mit Nebelschwaden und einem Schatten, der schräg über die Wolken fällt. Ohne Wolken darunter bleibt der Gipfel unsichtbar. Ein Klick in einen Gipfel wählt ihn aus: Klick auf eine Kante legt fest, ob sie Fuß (versinkt in den Wolken, hellblau) oder Grat (bleibt scharf, gold) ist, Punkte ziehen, „+“ auf Kanten einfügen, Rechtsklick auf einen Punkt löscht ihn, Ziehen im Gipfel verschiebt ihn, Rechtsklick in den Gipfel löscht ihn.
- Rechtsklick auf einen Marker (als GM, auf jeder Ebene) öffnet das Schnellmenü zum Aufdecken. In der Markerliste geht das über das Status-Symbol.
- Wird ein Ort zum Gerücht oder bekannt, sehen alle ein Banner, und der Marker erscheint mit Animation. Kamera-Schwenk und Chat-Eintrag lassen sich zuschalten.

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
