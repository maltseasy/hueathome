import Foundation
import Testing
@testable import HueAtHome

/// What a sensor's panel says (web/Sensor.jsx).
struct SensorLayoutTests {
    private let now = Date(timeIntervalSince1970: 1_797_000_000)

    private func moment(_ secondsAgo: Double) -> String { Moments.text(now.addingTimeInterval(-secondsAgo)) }

    /// The bedroom\u{2019}s sensor: it sees, and it measures light, air and a temperature.
    private func sensor(
        occupied: Bool? = true, reachable: Bool = true, since: String? = nil, offAt: String? = nil,
        lux: Double? = 12.4, temperature: Double? = 20.4
    ) -> Device {
        var device = Device.sensor("s", name: "Bedroom sensor", occupied: occupied ?? false)
        device.since = since
        device.offAt = offAt
        device.reachable = reachable
        device.capabilities["illuminance"] = Capability(type: "number", unit: "lx", access: "r")
        device.capabilities["temperature"] = Capability(type: "number", unit: "°C", access: "r", label: "Temperature")
        device.capabilities["total_volatile_organic_compounds"] = Capability(
            type: "number", unit: "ppb", access: "r", label: "Total volatile organic compounds")
        device.capabilities["linkquality"] = Capability(type: "number", access: "r")
        device.state["occupied"] = occupied.map(JSONValue.bool) ?? .null
        device.state["illuminance"] = lux.map(JSONValue.number) ?? .null
        device.state["temperature"] = temperature.map(JSONValue.number) ?? .null
        device.state["total_volatile_organic_compounds"] = .number(95)
        return device
    }

    @Test func aButtonSaysItsBatteryAndUntilItHasToldOneWhatItIs() {
        #expect(SensorLayout.headline(.button("b")) == "Battery 100%")
        #expect(SensorLayout.headline(.button("b", battery: nil)) == "Button")
        #expect(SensorLayout.headline(.button("k", battery: nil, presses: ["single", "rotate_left"])) == "Knob")
        var away = Device.button("b")
        away.reachable = false
        #expect(SensorLayout.headline(away) == "Sensor unreachable")
        // A press is an event, not a reading.
        #expect(SensorLayout.readings(of: .button("b")).map(\.key) == ["battery"])
    }

    // ---- what it sees, and the countdown ----

    @Test func aSensorSaysWhatItSeesAndCountsDownOnlyWhileTheRoomWillSwitchOff() {
        // The server will switch off four minutes from now.
        let ahead = moment(-240)
        let empty = sensor(occupied: false, offAt: ahead)
        #expect(SensorLayout.seen(empty, offAfterMs: nil, now: now) == "No one there")
        // A wait of none is a wait too: one changed to it while the room counts down lets that count run out.
        #expect(SensorLayout.seen(empty, offAfterMs: 0, now: now) == "No one there · off in 4:00")
        #expect(SensorLayout.seen(sensor(occupied: false), offAfterMs: 0, now: now) == "No one there")
        #expect(SensorLayout.seen(empty, offAfterMs: 300_000, now: now) == "No one there · off in 4:00")
        #expect(SensorLayout.seen(empty, offAfterMs: 300_000, now: now.addingTimeInterval(1)) == "No one there · off in 3:59")
        // The server's time is the one counted to, whenever the sensor last saw someone.
        #expect(SensorLayout.seen(sensor(occupied: false, since: moment(3600), offAt: ahead), offAfterMs: 300_000, now: now) == "No one there · off in 4:00")
        // The time is past: nothing left to count.
        #expect(SensorLayout.seen(empty, offAfterMs: 300_000, now: now.addingTimeInterval(240)) == "No one there")
        // Someone is there, or the sensor does not answer, or the server is not counting: no countdown.
        #expect(SensorLayout.seen(sensor(occupied: true, offAt: ahead), offAfterMs: 300_000, now: now) == "Someone there")
        #expect(SensorLayout.seen(sensor(occupied: false, reachable: false, offAt: ahead), offAfterMs: 300_000, now: now) == "Sensor unreachable")
        #expect(SensorLayout.seen(sensor(occupied: false, since: moment(60)), offAfterMs: 300_000, now: now) == "No one there")
        #expect(SensorLayout.seen(sensor(occupied: nil), offAfterMs: 300_000, now: now) == "No reading yet")
    }

    @Test func aRoomTooLightToSwitchOnSaysSoWhileSomeoneIsThere() {
        let rule = Presence(on: true, darkBelowLx: 50)
        func says(_ sensor: Device, _ off: Presence?) -> String {
            SensorLayout.seen(sensor, offAfterMs: nil, off: off, now: now)
        }
        #expect(says(sensor(lux: 80.4), rule) == "Someone there · too light to switch on (80 lx)")
        #expect(says(sensor(lux: 50), rule) == "Someone there · too light to switch on (50 lx)")
        // Dark enough, no limit, no reading, a rule that switches nothing on, no one there, or the room not off.
        #expect(says(sensor(lux: 49.9), rule) == "Someone there")
        #expect(says(sensor(lux: 80), Presence(on: true)) == "Someone there")
        #expect(says(sensor(lux: nil), rule) == "Someone there")
        #expect(says(sensor(lux: 80), Presence(darkBelowLx: 50)) == "Someone there")
        #expect(says(sensor(occupied: false, lux: 80), rule) == "No one there")
        #expect(says(sensor(lux: 80), nil) == "Someone there")
        #expect(SensorLayout.spoken(sensor(lux: 80), off: rule).hasPrefix("Bedroom sensor, Someone there · too light to switch on (80 lx), "))
    }

    @Test func theHoursOfARuleMayCrossMidnight() {
        #expect(SensorLayout.within(nil, nil, at: "12:00") && SensorLayout.within("07:00", nil, at: "03:00"))
        #expect(SensorLayout.within("07:00", "23:00", at: "07:00") && !SensorLayout.within("07:00", "23:00", at: "23:00"))
        #expect(SensorLayout.within("22:00", "06:00", at: "23:30") && SensorLayout.within("22:00", "06:00", at: "05:59"))
        #expect(!SensorLayout.within("22:00", "06:00", at: "12:00"))
    }

    @Test func theCountdownEndsWhenTheRoomWillSwitchOffAndIsWrittenInMinutesAndSeconds() throws {
        let end = try #require(SensorLayout.countdownEnd(sensor(occupied: false, offAt: moment(-240)), offAfterMs: 300_000))
        #expect(end == now.addingTimeInterval(240))
        #expect(SensorLayout.countdownEnd(sensor(occupied: true, offAt: moment(-240)), offAfterMs: 300_000) == nil)
        // Whenever the wait is a number, none included; never without a wait.
        #expect(SensorLayout.countdownEnd(sensor(occupied: false, offAt: moment(-240)), offAfterMs: 0) == end)
        #expect(SensorLayout.countdownEnd(sensor(occupied: false, offAt: moment(-240)), offAfterMs: nil) == nil)
        #expect(SensorLayout.minutes(272_000) == "4:32")
        #expect(SensorLayout.minutes(59_999) == "0:59")
        #expect(SensorLayout.minutes(3_605_000) == "60:05")
    }

    // ---- what it measures ----

    @Test func theReadingsAreWhatItOnlyMeasuresWithTheWordsItIsGiven() {
        let readings = SensorLayout.readings(of: sensor())
        // Light first, then the temperature, then the rest by name. The link quality has no value, and
        // presence is no number.
        #expect(readings.map(\.key) == ["illuminance", "temperature", "total_volatile_organic_compounds"])
        #expect(readings.map(\.label) == ["Light", "Temperature", "Air (VOCs)"])
        #expect(readings.map(\.value) == ["12 lx", "20 °C", "95 ppb"])
    }

    /// An Aranet4 as the page lists it: in the order it reports, each rounded and grouped.
    @Test func anAirSensorsReadingsGoInTheOrderItReportsThemAndAreGrouped() {
        var aranet = Device.airSensor("m")
        for (key, unit, label) in [("humidity", "%", "Humidity"), ("pressure", "hPa", "Pressure"), ("battery", "%", "Battery")] {
            aranet.capabilities[key] = Capability(type: "number", unit: unit, access: "r", label: label)
        }
        aranet.state.merge(["humidity": 29, "pressure": 1004.2, "battery": 52]) { _, new in new }
        let readings = SensorLayout.readings(of: aranet, locale: Locale(identifier: "en_GB"))
        #expect(readings.map(\.key) == ["co2", "temperature", "humidity", "pressure", "battery"])
        #expect(readings.map(\.value) == ["520 ppm", "22 °C", "29%", "1,004 hPa", "52%"])
        #expect(SensorLayout.listed(of: aranet).map(\.key) == ["temperature", "humidity", "pressure", "battery"])
        #expect(SensorLayout.headline(aranet) == "CO₂ 520 ppm")
    }

    @Test func withoutLightOrCO2ASensorLeadsWithTheFirstItMeasuresInThatOrder() {
        let sensor = Device(
            id: "t", name: "T", kind: "sensor",
            capabilities: [
                "battery": Capability(type: "number", unit: "%", access: "r", label: "Battery"),
                "temperature": Capability(type: "number", unit: "°C", access: "r", label: "Temperature"),
            ],
            state: ["battery": 80, "temperature": 21])
        #expect(SensorLayout.mainKey(of: sensor) == "temperature")
        #expect(SensorLayout.headline(sensor) == "Temperature 21 °C")
    }

    @Test func aReadingIsRoundedAsThePageRoundsAndOneWithoutAValueIsLeftOut() {
        #expect(SensorLayout.readings(of: sensor(lux: 12.5)).first?.value == "13 lx")
        #expect(SensorLayout.readings(of: sensor(lux: 12.4)).first?.value == "12 lx")
        #expect(SensorLayout.readings(of: sensor(temperature: -2.5)).first { $0.key == "temperature" }?.value == "-2 °C")
        #expect(SensorLayout.readings(of: sensor(lux: nil)).map(\.label) == ["Temperature", "Air (VOCs)"])
    }

    @Test func aReadingThatIsNotWrittenInTheSensorsCapabilitiesOrCanBeSetIsNotOne() {
        var device = sensor()
        device.capabilities["brightness"] = Capability(type: "number", min: 1, max: 100, unit: "%")
        device.state["brightness"] = 30
        device.capabilities["humidity"] = Capability(type: "number", access: "r", label: "Humidity")
        #expect(!SensorLayout.readings(of: device).contains { $0.key == "brightness" })
        // No value yet for one the sensor does list.
        #expect(!SensorLayout.readings(of: device).contains { $0.key == "humidity" })
        device.state["humidity"] = 41
        #expect(SensorLayout.readings(of: device).contains { $0.label == "Humidity" && $0.value == "41" })
    }

    // ---- its last hour ----

    @Test func whatTheSensorSaysNowIsAddedUnlessItsLastPointSaysItAlready() {
        let device = sensor()
        let earlier = HourPoint(at: moment(600), reachable: true, state: device.state)
        #expect(SensorLayout.adding(device, to: [earlier], at: now) == [earlier])
        var changed = device
        changed.state["illuminance"] = 30
        let added = SensorLayout.adding(changed, to: [earlier], at: now)
        #expect(added.count == 2 && added.last?.state["illuminance"] == 30 && added.last?.at == Moments.text(now))
        #expect(SensorLayout.adding(device, to: [], at: now).count == 1)
        var gone = device
        gone.reachable = false
        #expect(SensorLayout.adding(gone, to: [earlier], at: now).last?.reachable == false)
    }

    @Test func theChartHoldsEachPointUntilTheNextAndTheLastUntilNow() throws {
        let list = [
            HourPoint(at: moment(7200), reachable: true, state: ["occupied": false, "illuminance": 5]),
            HourPoint(at: moment(1800), reachable: true, state: ["occupied": true, "illuminance": 20]),
            HourPoint(at: moment(600), reachable: false, state: ["occupied": true, "illuminance": 20]),
        ]
        let points = SensorLayout.chart(list, key: "illuminance", now: now)
        #expect(points.count == 4)
        // What was said before the hour began is drawn from its start.
        #expect(points[0].at == now.addingTimeInterval(-3600) && points[0].someone == 0 && points[0].value == 5)
        #expect(points[1].someone == 1 && points[1].value == 20)
        // A sensor that does not answer shows neither someone nor a light level.
        #expect(points[2].someone == 0 && points[2].value == nil)
        #expect(points[3].at == now && points[3].someone == 0 && points[3].value == nil)
        #expect(SensorLayout.chart([], key: "illuminance", now: now).isEmpty)
        #expect(SensorLayout.chartLabel(of: sensor()) == "Light (lx)")
    }

    /// The server keeps one point from before the hour, and more age past it while no news comes. All of them
    /// drawn at the moment the hour began would pile their bands up above the chart.
    @Test func ofWhatWasSaidBeforeTheHourOnlyTheLastIsDrawnFromItsStart() {
        let list = [
            point(7000, ["occupied": true, "illuminance": 5]),
            point(5000, ["occupied": true, "illuminance": 8]),
            point(4000, ["occupied": false, "illuminance": 9]),
            point(60, ["occupied": true, "illuminance": 12]),
        ]
        let points = SensorLayout.chart(list, key: "illuminance", now: now)
        #expect(points.map(\.at) == [-3600.0, -60, 0].map { now.addingTimeInterval($0) })
        #expect(points.map(\.value) == [9, 12, 12])
        #expect(points.map(\.someone) == [0, 1, 1])
        // All of it from before: what it said last holds through the hour.
        #expect(SensorLayout.chart(Array(list.prefix(3)), key: "illuminance", now: now).map(\.value) == [9, 9])
    }

    /// VoiceOver reads a tile as one button: all that it shows, but for the countdown.
    @Test func aSensorsTileIsReadWithEveryReadingAndSinceWhen() throws {
        let since = moment(60)
        let at = try #require(Moments.parse(since))
        let read = SensorLayout.spoken(sensor(occupied: false, since: since))
        #expect(read == "Bedroom sensor, No one there, Light 12 lx, Temperature 20 °C, Air (VOCs) 95 ppb, since \(Moments.clock(at))")
        #expect(SensorLayout.spoken(.airSensor("m", name: "Air")) == "Air, CO₂ 520 ppm, Temperature 22 °C")
        #expect(SensorLayout.spoken(sensor(reachable: false, since: since)) == "Bedroom sensor, Sensor unreachable")
    }

    @Test func aSensorThatOnlyMeasuresTheAirLeadsWithItsCO2AndChartsIt() {
        var air = Device.airSensor("m")
        #expect(SensorLayout.headline(air) == "CO₂ 520 ppm")
        #expect(SensorLayout.seen(air, offAfterMs: 300_000, now: now) == "CO₂ 520 ppm")
        #expect(SensorLayout.readings(of: air).map(\.value) == ["520 ppm", "22 °C"])
        // Its panel leads with the CO₂ and lists the rest; one that sees people lists every reading.
        #expect(SensorLayout.listed(of: air).map(\.key) == ["temperature"])
        #expect(SensorLayout.listed(of: sensor()).count == SensorLayout.readings(of: sensor()).count)
        #expect(SensorLayout.mainKey(of: air) == "co2" && SensorLayout.chartLabel(of: air) == "CO₂ (ppm)")
        let list = [HourPoint(at: moment(600), reachable: true, state: air.state)]
        #expect(SensorLayout.chart(list, key: "co2", now: now).map(\.value) == [520, 520])
        air.state = [:]
        #expect(SensorLayout.headline(air) == "No reading yet")
        air.reachable = false
        #expect(SensorLayout.headline(air) == "Sensor unreachable")
        // One that sees people leads with what it sees, also when it measures light.
        #expect(SensorLayout.headline(sensor(occupied: true)) == "Someone there")
    }

    @Test func theChartHasATickEveryQuarterOfAnHourEndingNow() {
        let ticks = SensorLayout.ticks(now: now)
        #expect(ticks == [-2700, -1800, -900, 0].map { now.addingTimeInterval($0) })
    }

    // ---- what it reported ----

    private func point(_ secondsAgo: Double, reachable: Bool = true, _ state: Values) -> HourPoint {
        HourPoint(at: moment(secondsAgo), reachable: reachable, state: state)
    }

    @Test func theFeedSaysOnlyWhatChangedNewestFirstAndMakesPresenceStandOut() {
        let list = [
            point(300, ["occupied": false, "illuminance": 10, "temperature": 20.4]),
            point(200, ["occupied": false, "illuminance": 11, "temperature": 20.4]),
            point(100, ["occupied": true, "illuminance": 11, "temperature": 20.4]),
            point(50, ["occupied": true, "illuminance": 11, "temperature": 20.4]),
        ]
        let feed = SensorLayout.feed(sensor(), list)
        // The first says everything, and who is there at once. A coming or going is a line of its own; the one
        // that changed only a reading, as one that changed nothing, is not (the sensor sees people).
        #expect(feed.map(\.words) == ["Someone there", "No one there · Light 10 lx · Temperature 20 °C"])
        #expect(feed.map(\.big) == [true, true])
        #expect(feed.map(\.at) == [100, 300].map { now.addingTimeInterval(-$0) })
    }

    @Test func aDoorsTileAndFeedSayDoorOpenAndDoorClosedAndItsChartOpen() {
        let door = Device.door("d", name: "Hall door", open: true)
        #expect(SensorLayout.headline(door) == "Door open" && SensorLayout.spoken(door) == "Hall door, Door open")
        #expect(SensorLayout.seen(.door("d"), offAfterMs: 0, now: now) == "Door closed")
        // The band of its chart keeps the one word, as on the page.
        #expect(SensorLayout.band(of: door) == "Open" && SensorLayout.band(of: sensor()) == "Someone there")
        let list = [point(300, ["occupied": false]), point(200, ["occupied": true]), point(100, ["occupied": false])]
        #expect(SensorLayout.feed(door, list).map(\.words) == ["Door closed", "Door open", "Door closed"])
        // The band is drawn while it stood open.
        #expect(SensorLayout.chart(list, key: nil, now: now).map(\.someone) == [0, 1, 0, 0])
    }

    /// A sensor that sees people read its air every half minute, and its feed showed eight such rows with no one
    /// coming or going among them.
    @Test func aPresenceSensorsFeedListsComingsGoingsAndSilencesWithWhatChangedThen() {
        func air(_ secondsAgo: Double, occupied: Bool = true, lux: Double, voc: Double) -> HourPoint {
            let state: Values = [
                "occupied": .bool(occupied), "illuminance": .number(lux), "total_volatile_organic_compounds": .number(voc),
            ]
            return point(secondsAgo, state)
        }
        var list = [air(600, lux: 10, voc: 95)]
        // Eight readings 29 seconds apart: the numbers move, and most of what is written of them.
        for n in 0..<8 { list.append(air(500 - Double(n) * 29, lux: 10.2 + Double(n) / 10, voc: 96 + Double(n))) }
        list += [
            air(200, occupied: false, lux: 10, voc: 103),
            air(171, occupied: false, lux: 12, voc: 104),
            point(100, reachable: false, ["occupied": false]),
            point(70, reachable: false, ["occupied": false]),
            air(40, occupied: false, lux: 10, voc: 103),
            air(11, lux: 10.4, voc: 103),
        ]
        let feed = SensorLayout.feed(sensor(), list)
        #expect(
            feed.map(\.words) == [
                // Someone came: of the readings, nothing that is written differently from before.
                "Someone there",
                // Back after being silent, everything it reads is new.
                "No one there · Light 10 lx · Air (VOCs) 103 ppb",
                "Unreachable",
                // Someone went: the light that is written differently is said with it.
                "No one there · Light 10 lx",
                "Someone there · Light 10 lx · Air (VOCs) 95 ppb",
            ])
        #expect(feed.map(\.big) == [true, true, true, true, true])
    }

    @Test func aSensorThatOnlyMeasuresListsAReadingWhenWhatIsWrittenOfItChanges() {
        func air(_ secondsAgo: Double, co2: Double, temperature: Double) -> HourPoint {
            point(secondsAgo, ["co2": .number(co2), "temperature": .number(temperature)])
        }
        let list = [
            air(300, co2: 520.2, temperature: 22.4),
            // The numbers moved, and what is written of them (rounded) did not.
            air(250, co2: 520.4, temperature: 22.4),
            air(200, co2: 520.4, temperature: 22.2),
            air(100, co2: 521.2, temperature: 22.4),
            air(50, co2: 521.2, temperature: 22.6),
        ]
        let feed = SensorLayout.feed(.airSensor("a"), list)
        #expect(feed.map(\.words) == ["Temperature 23 °C", "CO₂ 521 ppm", "CO₂ 520 ppm · Temperature 22 °C"])
        #expect(feed.map(\.big) == [false, false, false])
        #expect(feed.map(\.at) == [50, 100, 300].map { now.addingTimeInterval(-$0) })
    }

    @Test func aSensorThatStopsAnsweringIsSaidOnceAndWhatItSaysWhenItReturnsIsEverything() {
        let list = [
            point(400, ["occupied": true, "illuminance": 10]),
            point(300, reachable: false, ["occupied": true, "illuminance": 10]),
            point(200, reachable: false, ["occupied": true, "illuminance": 10]),
            point(100, ["occupied": true, "illuminance": 10]),
        ]
        let feed = SensorLayout.feed(sensor(), list)
        // Away is said once, not again while it stays away; back, it is as if it said it all for the first time.
        #expect(feed.map(\.words) == ["Someone there · Light 10 lx", "Unreachable", "Someone there · Light 10 lx"])
        #expect(feed.map(\.big) == [true, true, true])
    }

    @Test func aValueThatWasMissingIsNotOneThatWasNull() {
        // Nothing said says nothing; then a null is news: it has no reading.
        let list = [point(200, [:]), point(100, ["occupied": .null])]
        #expect(SensorLayout.feed(sensor(), list).map(\.words) == ["No reading yet"])
    }
}
