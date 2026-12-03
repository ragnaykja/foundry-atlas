# Wayfinder's Atlas

Ein Foundry-VTT-Modul für Regions- und Weltkarten. Die Spielleitung markiert Orte, Gebiete, Routen und Beschriftungen, entscheidet, was die Gruppe schon weiß, und legt eine Wolkendecke über alles, was noch unentdeckt ist. Beim Erkunden ziehen die Wolken ab, markante Gipfel ragen schon vorher aus ihnen heraus.


<video src="https://github.com/ragnaykja/foundry-wayfinders-atlas/raw/main/docs/wolken-demo.mp4" controls muted loop playsinline width="100%"></video>

*Wolkennebel in Aktion: ziehende Wolken, freipusten mit dem Pinsel, Hexfelder aufdecken, GM-Sicht. ([Video direkt öffnen](docs/wolken-demo.mp4))*

## Überblick

- **Marker:** Orte, Gebiete, Routen und Beschriftungen mit eigenem Kartenstil, für alle Spieler sichtbar.
- **Infos auf Klick:** Hover-Karte und Info-Fenster mit Text, Bild, Journal, verknüpfter Szene, Personen und Aufträgen.
- **Entdeckung:** Jeder Marker ist unbekannt, ein Gerücht, bekannt oder besucht. Aufdecken mit Banner und Animation.
- **Wolkennebel:** ein Kriegsnebel aus Wolken, frei oder Hexfeld für Hexfeld aufzudecken, auf Wunsch automatisch durch die Bewegung der Gruppe.
- **Gipfel über den Wolken:** Berge aus dem Kartenbild ragen aus der Wolkendecke.
- **Vorlagen:** häufige Marker einmal gestalten und danach mit einem Klick setzen.
- **Wetter und Tageszeit:** Die Wolkendecke zieht mit dem Wind, Licht und Schatten folgen der Foundry-Spielzeit.
- **Spieler-Notizen:** Spieler setzen eigene Pins, privat oder für die Gruppe.

## Werkzeuge

Alle Werkzeuge liegen in der Szenensteuerung unter **Kartenmarker**.

| Werkzeug | Wer | Bedienung |
|---|---|---|
| Auswählen / Verschieben | alle | Marker anklicken öffnet Infos bzw. (GM) die Einstellungen, Ziehen verschiebt |
| Ort (Pin) | GM | Auf die Karte klicken |
| Gebiet | GM | Punkte setzen, Doppelklick, Enter oder Klick auf den ersten Punkt schließt |
| Route | GM | Punkte setzen, Doppelklick oder Enter beendet |
| Beschriftung | GM | Auf die Karte klicken |
| Bogen-Beschriftung | GM | Eine Linie zeichnen, der Text folgt ihr |
| Gipfel über den Wolken | GM | Umriss eines Bergs zeichnen |
| Wolken wegwischen | GM | Pinsel: legt Karte frei |
| Wolken malen | GM | Pinsel: deckt wieder zu |
| Wolkennebel | GM | Ganze Szene bedecken oder freigeben, Sichtweite fürs Erkunden |
| GM-Sicht | GM | Wolken durchscheinend oder echte Spielersicht |
| Private Spieler-Notizen zeigen | GM | private Notizen der Spieler ein-/ausblenden |
| Eigene Notiz | alle | Auf die Karte klicken |
| Legende & Markerliste | alle | Kategorien ein-/ausblenden, suchen, Klick schwenkt zum Marker |

Beim Zeichnen entfernt Rechtsklick oder Backspace den letzten Punkt, Esc bricht ab.

## Marker

### Aussehen

- **Symbole:** 44 einheitliche Kartensymbole (Burg, Stadt, Taverne, Hafen, Höhle, Drache …) oder ein eigenes Bild.
- **Formen:** Kreis, Stecknadel, Wappenschild, Raute, Quadrat oder nur das Symbol.
- **Abzeichen:** Auftrag (!), Gefahr, Handel, Info, Besonders. Bei offenen Aufträgen erscheint das „!“ automatisch.
- **Gebiete:** Territorium mit weichem Rand, schraffiert, gestrichelte Grenze oder Fläche.
- **Routen:** durchgezogen, gestrichelt oder gepunktet, mit Entfernung aus dem Szenenraster und Reisezeit.
- **Beschriftungen:** jede Foundry-Schriftart, Zeichenabstand, Drehung, Banner-Stil, auf Wunsch entlang einer Kurve.
- **Detailstufen:** Stufe 1 ist immer sichtbar, Stufe 2–4 erscheinen erst beim Hineinzoomen. Die Spielleitung sieht in der Kartenmarker-Ebene immer alles.
- **Kategorien:** erscheinen in der Legende. Jeder Spieler kann sie für sich ein- und ausblenden.

### Punkte bearbeiten

Gebiete, Routen und Bogen-Beschriftungen lassen sich nachträglich umformen. Im Auswahl-Werkzeug zeigt ein Klick auf die Form ihre Punkte:

- Punkt ziehen verschiebt ihn.
- „+“ auf einer Kante ziehen fügt einen Punkt ein.
- Rechtsklick auf einen Punkt löscht ihn.
- Ein weiterer Klick auf die Form öffnet ihre Einstellungen, ein Klick auf die leere Karte hebt die Auswahl auf.

### Infos und Verknüpfungen

- **Hover-Karte:** Bild, Kurztext, offene Aufträge, Personen vor Ort und verknüpfte Szene.
- **Journal:** Journaleintrag oder -seite in den Marker ziehen, das Info-Fenster öffnet ihn.
- **Szene:** z. B. die Stadtkarte verknüpfen. Im Info-Fenster gibt es dann „Szene ansehen“ und (GM) „Für alle aktivieren“.
- **Personen vor Ort:** Akteure in den Marker ziehen. Spieler sehen nur Akteure, auf die sie Zugriff haben.
- **Aufträge:** offen, erledigt oder gescheitert, auf Wunsch geheim.

### Vorlagen

Häufige Marker mit einem Klick setzen:

1. Ein Erstellen-Werkzeug wählen, z. B. **Ort markieren (Pin)**. Daneben öffnet sich das Vorlagen-Fenster mit den passenden Vorlagen.
2. Eine Vorlage anklicken, z. B. *Dorf*.
3. Auf die Karte klicken – der Marker ist sofort fertig, ohne Dialog. Bei Gebieten, Routen und Bogen-Beschriftungen zeichnest du wie gewohnt, den Rest liefert die Vorlage.

**Ohne Vorlage** (oben im Fenster, voreingestellt) öffnet wie bisher den Dialog.

**Mitgeliefert**, nach Wichtigkeit auf einer Regionskarte geordnet:

| Kategorie | Vorlagen |
|---|---|
| Siedlungen | Hauptstadt, Stadt, Dorf, Weiler, Burg, Hafen, Tempel |
| Wildnis | Berg, Wald, See, Höhle, Pass |
| Abenteuer | Dungeon, Ruine, Turm, Lager, Drachenhort, Gefahr, Auftrag |
| Dienste | Taverne, Händler, Schmiede, Bibliothek |
| Gebiete | Reich, Waldgebiet, Sumpf, Gefahrenzone, Unerforscht (unbekannt, mit Wolken) |
| Wege & Schrift | Straße, Pfad, Seeweg, Flussname (entlang einer Linie), Regionsname |

Größe und Detailstufe folgen der Bedeutung: Hauptstädte sind groß und immer sichtbar, Dienste klein und erst beim Hineinzoomen. Die Kategorie wird zur Legenden-Kategorie, Spieler können also z. B. Dienste ausblenden. Selten gebrauchte Kategorien lassen sich im Fenster einklappen.

**Eigene Vorlagen:** Im Bearbeiten-Dialog eines Markers auf **Als Vorlage** klicken, Namen und Kategorie wählen. Gespeichert wird das Aussehen – Symbol, Form, Abzeichen, Farben, Schrift, Stil, Kategorie, Detailstufe, Wissensstand –, nicht Ort oder Beschreibung. Eigene Vorlagen gelten für die ganze Welt und lassen sich im Fenster über das × löschen.

### Spieler-Notizen

Spieler setzen mit „Eigene Notiz“ eigene Pins, privat oder für die Gruppe sichtbar, und können sie verschieben und bearbeiten. Gespeichert wird über eine Spielleitung, die gerade online ist.

Private Notizen sieht die Spielleitung halb durchsichtig in der Farbe des jeweiligen Spielers. Der Knopf **Private Spieler-Notizen zeigen** in der Kartenmarker-Leiste blendet sie ein und aus, die Deckkraft steht in den Moduleinstellungen. Andere Spieler sehen fremde private Notizen nie.

## Entdeckung

| Stand | Spieler sehen |
|---|---|
| Unbekannt | nichts |
| Gerücht | nur Gerücht-Titel und -Text, gestrichelt und kursiv. Orte auf Wunsch nur als Kreis um die ungefähre Lage |
| Bekannt | den Marker |
| Besucht | den Marker mit Häkchen |

- **Schnellmenü:** Rechtsklick auf einen Marker (GM, auf jeder Ebene) wechselt den Stand. In der Markerliste geht das über das Status-Symbol.
- **Aufdecken:** Wird ein Ort zum Gerücht oder bekannt, sehen alle ein Banner, und der Marker erscheint mit Animation. Kamera-Schwenk und Chat-Eintrag lassen sich zuschalten.
- **Aufdecken öffnet den Wolkennebel:** Wird ein Ort bekannt oder besucht, zieht der Wolkennebel dort für alle sichtbar ab – um Orte 1,5 Felder herum, entlang von Routen und Bogen-Beschriftungen, über der ganzen Fläche von Gebieten. Gerüchte öffnen nichts.
- **Entdecken durch Nähe:** Kommt ein erkundender Token auf seinem Weg einem unbekannten Ort oder Gerücht in Sichtweite, wird der Ort bekannt – mit Banner, und der Nebel öffnet sich dort. Gebiete werden entdeckt, sobald die Gruppe sie betritt. Für versteckte Orte das Häkchen *Durch Nähe entdecken* im Tab *Entdeckung* abschalten.
- **Wolken über Gebieten:** Mit „Wolken, solange unbekannt“ (Tab *Entdeckung*) liegt ein unbekanntes Gebiet für Spieler unter Wolken. Als Gerücht lichten sie sich, beim Aufdecken ziehen sie für alle sichtbar ab.

## Wolkennebel

Eine Wolkendecke über der ganzen Szene, die du Stück für Stück freilegst.

- **Bedecken:** Knopf *Wolkennebel* → *Alles bedecken*. Alternativ mit *Wolken malen* nur einzelne Bereiche bedecken.
- **Freilegen:** *Wolken wegwischen* – die getroffenen Wolken ziehen für alle sichtbar ab.
- **Pinsel-Fenster:** erscheint, solange ein Wolken-Pinsel aktiv ist. Es bietet Pinselgröße, Umschalter *Freier Pinsel* / *Hexfelder*, Rückgängig sowie Alles bedecken / freigeben.
- **Hexfelder:** Im Feld-Modus deckt ein Klick genau ein Hex- bzw. Rasterfeld auf oder zu, Ziehen erfasst mehrere Felder – ideal für Hexcrawls.
- **Tasten:** `[` und `]` ändern die Pinselgröße, `Strg+Z` nimmt den letzten Strich zurück.
- **Was Spieler sehen:** Die Wolken liegen über Karte, Tokens, Markern und Notizen. Marker unter Wolken reagieren für Spieler nicht und fehlen in ihrer Markerliste, bis die Stelle frei ist.
- **Aussehen:** Die Wolkendecke übernimmt einen leichten Farbstich aus dem Kartenbild und wirft einen weichen Schatten auf die freie Karte.

### Erkunden durch Bewegung

Bewegt sich die Gruppe, ziehen die Wolken entlang ihres Wegs ab – im Tempo des Tokens.

- **Sichtweite der Szene:** im Wolkennebel- oder Pinsel-Fenster unter *Erkunden: Sichtweite (Felder)*. Sie gilt für alle Tokens von Spielern auf dieser Szene, 0 schaltet das Erkunden aus.
- **Reichweite eines Tokens:** in den Token-Einstellungen (Reiter *Sicht*) unter *Aufdeckungs-Reichweite*. Leer heißt Szenenwert, eine Zahl über 0 lässt diesen Token mit genau dieser Reichweite erkunden – auch einen Gruppen-Token, der dem GM gehört. 0 schaltet ihn ab.
- Gespeichert wird über die aktive Spielleitung. Ohne GM online wird beim Bewegen nichts aufgedeckt.

### Ziehende Wolken

Die Wolkendecke zieht mit dem Wind über die Karte. Was sie verdeckt, bleibt dabei verdeckt: Aufgedecktes bleibt aufgedeckt, und die Gipfel stehen still, was sie zusätzlich aus den Wolken hebt. Das Tempo stellst du unter *Ziehende Wolken (Tempo)* ein, 0 schaltet es ab.

### Tageszeit

Mit *Licht folgt der Spielzeit* richtet sich das Licht nach der Zeit, die Foundry intern zählt (`game.time.worldTime`, Tageslänge aus dem Kalender der Welt):

- **Morgens** warmes Licht, **mittags** neutral, **abends** Orange, **nachts** dunkles Blau – auf Wolken und Gipfeln.
- **Schatten** wandern mit der Sonne: morgens nach Westen, abends nach Osten, bei tiefer Sonne länger, nachts kaum sichtbar.
- Wird die Spielzeit vorgestellt, ändert sich das Licht für alle sofort.

Spielzeit 0 ist Mitternacht. Wer die Zeit nicht nutzt, schaltet die Einstellung ab.

### GM-Sicht

Der Augen-Knopf schaltet zwischen durchscheinenden Wolken und der echten Spielersicht um. Er gilt für Wolkennebel, Gebietswolken und Gipfel und auch beim Pinseln. Wie durchscheinend, legt *GM-Sicht: Deckkraft der Wolken* in den Moduleinstellungen fest. Spieler sehen die Wolken immer voll deckend.

## Gipfel über den Wolken

Markante Berge können aus der Wolkendecke herausragen, auch wenn das Land darum noch unentdeckt ist.

1. Werkzeug *Gipfel über den Wolken* wählen und den Berg auf dem Kartenbild eng umranden. Doppelklick oder Enter schließt den Umriss.
2. Liegen Wolken darunter, wird genau dieses Stück Karte über den Wolken gezeichnet. Ohne Wolken darunter bleibt der Gipfel unsichtbar und verdeckt keine Tokens.

**Fuß und Grat:** Jede Kante des Umrisses ist entweder **Fuß** (hellblau, endet weich in den Wolken) oder **Grat** (gold, bleibt scharf). Neue Gipfel nutzen ihre unteren Kanten als Fuß.

**Bearbeiten** mit aktivem Gipfel-Werkzeug:

- In einen Gipfel klicken wählt ihn aus.
- Klick auf eine Kante oder ihr „+“ schaltet zwischen Fuß und Grat um.
- „+“ ziehen fügt einen Punkt ein, Punkte ziehen verschiebt sie, Rechtsklick auf einen Punkt löscht ihn.
- In den Gipfel klicken und ziehen verschiebt ihn, Rechtsklick in den Gipfel löscht ihn.

Gipfel brauchen ein Hintergrundbild der Szene.

## Einstellungen

**Moduleinstellungen**

| Einstellung | Wirkung |
|---|---|
| Wissensstand neuer Marker | Stand, mit dem neue Marker angelegt werden |
| Entdeckungen ankündigen | Banner für alle, wenn ein Ort zum Gerücht oder bekannt wird |
| Kamera zur Entdeckung schwenken | schwenkt die Spieleransicht zum aufgedeckten Ort |
| Entdeckungen im Chat festhalten | Chat-Eintrag, Klick darauf schwenkt zum Ort |
| Detailstufen beim Zoomen / Detailstufen-Faktor | blendet Marker je nach Zoom ein |
| Reisestrecke pro Tag | für die Reisezeit von Routen, 0 blendet sie aus |
| Spieler-Notizen erlauben | erlaubt Spielern eigene Pins |
| Aufdecken öffnet den Wolkennebel | Nebel zieht ab, wenn ein Ort bekannt wird |
| Orte durch Nähe entdecken | erkundende Tokens entdecken Orte in Sichtweite |
| GM-Sicht: Deckkraft der Wolken | wie deutlich GMs die Wolken sehen, gilt für alle GMs |
| Deckkraft privater Spieler-Notizen (GM) | wie deutlich der GM private Notizen der Spieler sieht |
| Ziehende Wolken (Tempo) | wie schnell das Wolkenmuster zieht, 0 = aus |
| Licht folgt der Spielzeit | Tageszeit-Licht und wandernde Schatten |

**Pro Szene:** Erkunden-Sichtweite (Wolkennebel- oder Pinsel-Fenster).
**Pro Token:** Aufdeckungs-Reichweite (Token-Einstellungen, Reiter *Sicht*).

## Installation

In Foundry unter *Add-on-Module → Modul installieren* diese Manifest-URL einfügen:

```
https://github.com/ragnaykja/foundry-wayfinders-atlas/releases/latest/download/module.json
```

Für die Entwicklung den Ordner in das `modules`-Verzeichnis der Foundry-Daten verlinken. Der Ordnername muss der Modul-ID entsprechen:

```bash
ln -s /pfad/zu/foundry-wayfinders-atlas "$HOME/Library/Application Support/FoundryVTT/Data/modules/wayfinders-atlas"
```

## Umstieg von „Atlas Markers“

Das Modul hieß früher *Atlas Markers* (Modul-ID `atlas-markers`). Seit Version 0.7.1 heißt es *Wayfinder's Atlas* mit der ID `wayfinders-atlas` – für Foundry ein neues Modul:

1. *Wayfinder's Atlas* über die Manifest-URL oben installieren.
2. In der Welt *Atlas Markers* deaktivieren und *Wayfinder's Atlas* aktivieren.
3. Als GM die Welt laden: Alle Daten aus *Atlas Markers* – Marker, Wolkennebel, Gipfel, Sichtweiten, Token-Reichweiten, Einstellungen und Vorlagen – werden automatisch übernommen. Eine Meldung bestätigt das.
4. Danach kann *Atlas Markers* deinstalliert werden.

Die alten Daten werden nur kopiert, nicht verändert.

## Kompatibilität

Foundry VTT ab Version 12, freigegeben für Version 14.

## Technische Hinweise

- Alle Daten liegen in den Flags der Szene unter `wayfinders-atlas`: `markers` (Marker), `fog` (Wolkennebel), `peaks` (Gipfel) und `exploreRadius` (Sichtweite). Die Reichweite eines Tokens liegt in dessen Flags, die Vorlagen in einer Welt-Einstellung.
- Szenen-Flags werden an alle Clients übertragen. Was Spieler nicht wissen sollen, zeigt das Modul nirgends in der Oberfläche an; technisch steht es aber im Datensatz der Szene.
- Wolken und Gipfel werden einmal vorberechnet und kosten im laufenden Spiel wenig Leistung.

## Mitwirkende

- [Ragna](https://github.com/ragnaykja)
