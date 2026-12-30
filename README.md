# Pellet Stove Card

An animated, futuristic Home Assistant card for **pellet stoves** that have no smart features of their own.
It reads what the stove is doing from a **smart plug that measures watts** and turns it on or off by
pressing the stove's real button with a **SwitchBot Bot**.

![Pellet Stove Card](images/preview.png)

*Italiano più sotto ⬇️*

## What it shows

- **Phase** worked out from the watts: Off, Ignition (glow plug), Running, Final cleaning
- **Animated fire** (particle flames, ember during ignition, smoke during cleaning)
- **New in 1.1.0:** the two fans on top spin faster as the power goes up, with warm air coming out, pellets fall from the auger into the burn pot, and the stove outline glows while it is on
- **Power level 1–5**, from the average of the last minute, calibrated with your own readings
- Watts now, time since ignition, **kWh and cost today / this week**, indoor and outdoor temperature
- One big button that presses the stove button through the SwitchBot (tap twice to confirm)
- **Safe double tap (1.1.3):** the first tap arms the press for 3 seconds; if the stove changes phase or the SwitchBot changes state in the meantime, the confirmation is cancelled and nothing is sent
- If the power sensor in `entity` does not exist (typo, renamed entity) the card says **Entity not found: `<id>`** and recovers by itself when it appears
- A **green / red dot**: green blinking = command received, red = SwitchBot unreachable or the press failed, so retry

## What you need

1. **SwitchBot Bot** (press mode) stuck on the stove's on/off button, added to Home Assistant with the SwitchBot integration.
2. **A smart plug that measures power** on the stove's power cable (for example a Shelly Plug). Leave it always on: the card only *reads* it.
3. **Bluetooth that reaches the stove**: the Home Assistant Bluetooth adapter, an **ESPHome Bluetooth proxy** (an ESP32) near the stove, or a **SwitchBot Hub**.
4. Home Assistant 2024.1 or newer.

> ⚠️ The card never switches the plug off. Cutting the power to a running pellet stove skips its cleaning cycle.

## Installation

**HACS (recommended):** Pellet Stove Card is in the default HACS catalog.
Open HACS → search for **Pellet Stove Card** → **Download** → refresh the browser.
On Home Assistant 2026.11 and newer HACS is built in: you find it under **Settings → Marketplace**.

**Manual:** copy `dist/pellet-stove-card.js` to `/config/www/` and add it as a dashboard resource:
`/local/pellet-stove-card.js` (type: JavaScript module).

## Configuration

```yaml
type: custom:pellet-stove-card
entity: sensor.stove_plug_power          # required: power sensor of the plug (W)
switchbot: switch.bot_stove              # required: SwitchBot Bot switch
energy: sensor.stove_plug_energy         # optional: energy sensor (kWh) for today/week
price: input_number.energy_price         # optional: price per kWh
room_temperature: sensor.living_room_temperature   # optional
outdoor_temperature: sensor.outdoor_temperature    # optional
name: Pellet stove                       # optional
area: Living room                        # optional
levels: [55, 64, 73, 85, 99]             # optional: average watts at power 1..5
```

| Option | Default | Meaning |
|---|---|---|
| `off_below` | `10` | Below this many watts the stove is off |
| `ignition_above` | `200` | Above this many watts the glow plug is on |
| `ignition_minutes` | `14` | How long ignition usually lasts, in minutes (1–120); also shown in the ignition label |
| `cleaning_min` / `cleaning_max` | `35` / `54` | Watt range of the final cleaning |
| `cleaning_spread` | `4` | Cleaning = watts flat within this range for 45 s (no auger peaks) |
| `levels` | `[55, 64, 73, 85, 99]` | Average watts at power 1–5 |
| `language` | from Home Assistant | `it` or `en` |

### Calibrating your stove

Every stove is different. Set power 1, wait a minute and note the average watts in the plug's history,
then do the same for 2, 3, 4 and 5, and put the five numbers in `levels`.
While running, the auger makes short peaks every ~20 s; during the final cleaning the watts stay flat.
That is how the card tells them apart.

---

## Italiano

Scheda animata per Home Assistant pensata per le **stufe a pellet** senza Wi‑Fi.
Legge cosa sta facendo la stufa dai **watt di una presa smart** e la accende o spegne premendo il tasto vero
con uno **SwitchBot Bot**.

**Serve:** SwitchBot Bot, una presa smart che misura i watt (es. Shelly Plug), il Bluetooth vicino alla stufa
(adattatore di Home Assistant, proxy Bluetooth ESPHome con un ESP32 oppure SwitchBot Hub).

**Mostra:** fase (spenta, accensione, accesa, pulizia finale), fiamme animate, ventole che girano più veloci con la potenza e aria calda, pellet che cadono nel braciere, bordo luminoso quando è accesa (novità della 1.1.0), potenza 1–5 tarata sui tuoi valori,
consumi e costi di oggi e della settimana, temperature, pulsante grande con doppio tocco di conferma (3 secondi; annullato se la stufa cambia fase o lo SwitchBot cambia stato)
e pallino verde (comando arrivato) o rosso (riprova).

Se il sensore `entity` non esiste la scheda scrive «Entità non trovata: `<id>`».

La scheda non spegne mai la presa: togliere corrente alla stufa accesa salta la pulizia finale.

## License

MIT
