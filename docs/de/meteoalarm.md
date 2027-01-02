# ioBroker.meteoalarm

## Zur VIS hinzufügen
Am einfachsten lässt es sich zur Vis hinzufügen, indem das Widget basic - html verwendet und dort {meteoalarm.0.htmlToday} eingegeben wird. Das ergibt ein vorgefertigtes HTML-Widget, das im Adapter-Setup angepasst werden kann.

# Einstellungen

## Standort
Die Position des Standorts (Breiten- und Längengrad) eingeben, aus den Systemeinstellungen übernehmen oder auf die Karte klicken.
Nach dem Speichern ermittelt der Adapter die Meteoalarm-Region(en) der Position selbst und zeigt sie in den Einstellungen an.
Wird keine Region gefunden, bitte prüfen, ob der Standort auf der Karte von https://meteoalarm.org angezeigt wird.

## Einstellungen
"Keine Hintergrundfarbe im HTML-Widget": 
Möglichkeit, das HTML-Widget ohne Hintergrundfarbe zu verwenden (z. B. wenn der Zustand „color“ verwendet werden soll, um das gesamte Widget zu füllen, nicht nur das HTML-Widget)

"Weiße Icons für Widgets": 
Weiße statt schwarze Icons verwenden.

"Icon-Größe im HTML-Widget": 
Legt die Größe des Icons im HTML-Widget fest

"Kein Icon im HTML-Widget anzeigen":
Im HTML-Widget wird kein Icon verwendet. In den Objekten ist es weiterhin abrufbar. Dies ist nützlich, wenn das Icon getrennt vom Widget angezeigt werden soll - z. B. in einer größeren Größe.

"Heute/Morgen/Gestern statt Wochentag"
Anzeige in der Kopfzeile des Widgets anstelle des Wochentags "heute", "morgen" oder "gestern".

"Farben der Warnstufen (Hintergrund im HTML-Widget und Zustände „color“)": 
Möglichkeit, die Farben für die verschiedenen Alarmstufen im HEX-Code zu definieren. Verwendet für den Hintergrund im HTML-Widget und auch für die Zustände „color“, um die Farbe manuell einem anderen Widget zuzuweisen.

## Warntypen
Hier wird festgelegt, welche Warnstufen und Warntypen verfolgt werden. Dies hat Auswirkungen auf die Alarmobjekte, auf das HTML-Widget und auf das JSON-Objekt.

## Benachrichtigungen
Es ist möglich, die Benachrichtigungen vom Adapter per Mail, Telegram, Signal oder Pushover senden zu lassen.

* Signal
* Mail
* Pushover
* Telegram
* Synochat

Verfügbare Einstellungen:
* Region anzeigen: Wenn diese Einstellung aktiviert ist, wird der Name der Region(en) zur Benachrichtigung hinzugefügt.
* Warnstufe als Text (z. B. „Warnstufe 3/4“): Zusätzlich zu den Warnsymbolen den Text „Warnstufe N/4“ hinzufügen
* Ohne Beschreibung der Warnung: Der Benachrichtigung keine Beschreibung der Warnung hinzufügen - z. B. für Alexa
* „Alle Wetterwarnungen aufgehoben“ senden: Diese Benachrichtigung senden, wenn alle Alarme beendet sind und derzeit keine Warnung vorliegt
* Darstellung der Warnstufe: Auswahl der Symbole, die der Benachrichtigung hinzugefügt werden


## Benachrichtigungsfilter
Hier wird festgelegt, welche Warnstufen und -typen für die Benachrichtigungen verwendet werden sollen. Wichtig: Wenn eine Stufe oder ein Typ in der Einstellung "Warntypen" nicht verfolgt wird, kann sie bzw. er in den Benachrichtigungen nicht verfolgt werden.

# Objekte

## Übergreifende Objekte

|Objekt Name|Beschreibung|                                                                       
|:---:|:---:|
|JSON|JSON mit allen Alarm-Daten. Struktur: Event, Description,Level,Start Date, Icon, Alarmtype|
|color|Farbcode der höchsten verfügbaren Alarmstufe|
|htmlToday|HTML Widget (Anpassbar im Setup)|
|lastUpdate|Letztes Update von Meteoalarm|
|level|Maximal verfügbare Alarmstufe|
|link|Feed Link|
|location|Standort Name|
|noOfAlarms|Anzahl verfügbarer Alarme|
|notification|Objekt, das sich ändert, wenn ein neuer Alarm hinzugefügt wird. Kann für Benachrichtigungen verwendet werden.|


## Objekte, die für jeden Alarm erstellt werden
Diese Objekte werden für jeden Alarm erstellt.

|Objektname|Beschreibung|                                                                       
|:---:|:---:|
|color|Hex-Code für Alarm - kann im Setup für die verschiedenen Stufen eingestellt werden|
|description|Langbeschreibung|
|effective|Start Datum/Uhrzeit des Events|
|event|Event Type|
|expires|End Datum/Uhrzeit des Events|
|headline|Kurzbeschreibung|
|icon|Link zum Symbol|
|level|Alarmstufe als Zahl (Alarmstufen siehe unten)|
|levelText|Alarmstufe in Worten|
|link|Link zum xml|
|sender|Absender der Warnung (e.g. Deutscher Wetterdienst")|
|sent|Sendedatum/Uhrzeit|
|type|Alarmtyp als Zahl (Alarmzypen siehe unten)|
|typeText|Alarmtyp als Wort|
|updateIdentifier|Nicht relevant|

# Alarmdetails

## Alarmstufen
|Alarmstufen|Nummer|Beschreibung|                                                                       
|:---:|:---:|:---:|
|Grün|1|Derzeit liegt keine Warnung vor|
|Gelb|2|Das Wetter ist potenziell gefährlich. Die vorhergesagten Wetterphänomene sind nicht ungewöhnlich, aber bei Aktivitäten, die meteorologischen Risiken ausgesetzt sind, sollte man erhöhte Aufmerksamkeit walten lassen. Es empfiehlt sich, sich über die zu erwartenden meteorologischen Bedingungen zu informieren und keine vermeidbaren Risiken einzugehen|
|Orange|3|Das Wetter ist gefährlich. Ungewöhnliche meteorologische Phänomene sind vorhergesagt worden. Beschädigungen und Unfälle sind wahrscheinlich. Große Aufmerksamkeit und Vorsicht sind geboten; über die zu erwartenden meteorologischen Bedingungen sollte man sich auf dem Laufenden halten|
|Rot|4|Das Wetter ist sehr gefährlich. Ungewöhnlich intensive meteorologische Phänomene wurden vorhergesagt. Extreme Schäden und Unfälle, oft über große Gebiete hinweg, bedrohen Leben und Eigentum|

## Warntypen
|Warntyp|Beschreibung|                                                                       
|:---:|:---:|
|1|Wind|
|2|Schnee und Eis|
|3|Gewitter|
|4|Nebel|
|5|Hohe Temperatur|
|6|Niedrige Temperatur|
|7|Küstenereignis|
|8|Waldbrand|
|9|Lawine|
|10|Regen|
|11|Unbekannt|
|12|Hochwasser|
|13|Überflutung durch Regen|

# Unterstützte Länder
* Österreich
* Deutschland
* Belgien
* BosnienHerzegowina
* Kroatien
* Zypern
* Tschechische Republik
* Dänemark
* Estland
* Finnland
* Frankreich
* Griechenland
* Ungarn
* Island
* Israel
* Italien
* Lettland
* Litauen
* Luxemburg
* Malta
* Niederlande
* Norwegen
* Polen
* Rumänien
* Serbien
* Slowakei
* Slowenien
* Spanien
* Schweden
* Schweiz
* UK

Falls ein Land fehlt, bitte einen Eintrag auf github erstellen, und ich versuche, es hinzuzufügen

# Nicht unterstützte Länder
* Portugal (Geocode-Datei von meteoalarm.org ist wahrscheinlich falsch)
* Bulgarien (Geocode-Datei von meteoalarm.org ist wahrscheinlich nicht korrekt)