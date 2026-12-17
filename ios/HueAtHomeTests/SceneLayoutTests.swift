import Foundation
import Testing
@testable import HueAtHome

/// What the scene tiles say, what the builder offers and when it can be saved, how a light is set by hand
/// (web/Scenes.jsx), and how a scene is kept as the server sends it.
struct SceneLayoutTests {
    private func decode<T: Decodable>(_ json: String) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    private func scene(
        _ id: String, _ name: String, group: String = "r", colors: [String] = [], about: String = "",
        dynamic: Int? = nil, playing: Bool = false, lights: [LightScene.Light] = []
    ) -> LightScene {
        LightScene(
            id: id, name: name, group: group, lights: lights, colors: colors, about: about,
            dynamic: dynamic.map { .init(speed: $0) }, playing: playing)
    }

    // ---- as the server sends them ----

    @Test func aSnapshotKeepsItsScenesAndASceneThatCannotBeReadDoesNotCostTheRest() throws {
        let snapshot: Snapshot = try decode(
            """
            {"scenes":[
              {"id":"a","name":"Sunset","group":"r","lights":[{"device":"d","set":{"color":"#ff0000","brightness":40}}],
               "brightness":80,"colors":["#ff7a3d"],"about":"Slow","dynamic":{"speed":60},"playing":true},
              {"name":"No id"},
              {"id":"b","group":"all"}]}
            """)
        #expect(snapshot.scenes.map(\.id) == ["a", "b"])
        let sunset = snapshot.scenes[0]
        #expect(sunset.dynamic?.speed == 60 && sunset.playing && sunset.brightness == 80)
        #expect(sunset.lights.first?.device == "d" && sunset.lights.first?.set.brightness == 40)
        // What the server leaves out is a default, not an error.
        let bare = snapshot.scenes[1]
        #expect(bare.name == "" && bare.lights.isEmpty && bare.brightness == 100 && bare.dynamic == nil && !bare.playing)
    }

    @Test func aScenesChangeReplacesAddsAndRemoves() throws {
        var snapshot = Snapshot()
        let made = #"{"id":"x","name":"Evening","group":"all","lights":[],"brightness":100,"colors":[],"about":"","dynamic":null,"playing":false}"#
        snapshot.apply(try decode(#"{"type":"scenes","id":"x","value":\#(made)}"#))
        #expect(snapshot.scenes.map(\.name) == ["Evening"])
        snapshot.apply(try decode(#"{"type":"scenes","id":"x","value":{"id":"x","name":"Evening","group":"all","playing":true,"dynamic":{"speed":30}}}"#))
        #expect(snapshot.scenes.count == 1 && snapshot.scenes[0].playing && snapshot.scenes[0].dynamic?.speed == 30)
        snapshot.apply(try decode(#"{"type":"scenes","id":"x","value":null}"#))
        #expect(snapshot.scenes.isEmpty)
    }

    // ---- the tiles ----

    @Test func aRoomsScenesAreByNameAndNumbersCountAsNumbers() {
        let snapshot = {
            var snapshot = Snapshot()
            snapshot.scenes = [
                scene("1", "Look 10"), scene("2", "Look 2"), scene("3", "Evening", group: "all"), scene("4", "Calm"),
                scene("5", "Other", group: "x"),
            ]
            return snapshot
        }()
        #expect(SceneLayout.tiles(of: "r", in: snapshot).map(\.name) == ["Calm", "Look 2", "Look 10"])
        #expect(SceneLayout.tiles(of: "all", in: snapshot).map(\.name) == ["Evening"])
        #expect(SceneLayout.tiles(of: "none", in: snapshot).isEmpty)
    }

    @Test func aTileSaysThatItMovesAndWhatItWasMadeFrom() {
        #expect(SceneLayout.tile(scene("a", "Sunset", about: "A slow sunset", dynamic: 50)).about == "Moves · A slow sunset")
        #expect(SceneLayout.tile(scene("a", "Sunset", about: "A slow sunset")).about == "A slow sunset")
        #expect(SceneLayout.tile(scene("a", "Sunset", dynamic: 50)).about == "Moves")
        #expect(SceneLayout.tile(scene("a", "Sunset")).about == "")
    }

    @Test func onlyASceneWhoseColoursAreMovingSaysSo() {
        #expect(SceneLayout.tile(scene("a", "Sunset", dynamic: 50, playing: true)).level == "Moving")
        #expect(SceneLayout.tile(scene("a", "Sunset", dynamic: 50)).level == "")
        #expect(SceneLayout.button("Sunset", moving: false) == "Sunset: show on the lights")
        #expect(SceneLayout.button("Sunset", moving: true) == "Sunset: stop")
        #expect(SceneLayout.tile(scene("a", "Sunset", group: "g")).opens == SceneTarget(scene: "a", group: "g"))
    }

    @Test func aTileGlowsInTheColoursItWasMadeFromOrElseInThoseOfItsLights() {
        // Which colours, not their order: how a tile lays its colours out is `Glow`'s rule (GlowRuleTests).
        let colours = { (glow: Glow) in Set(glow.colors) }
        #expect(colours(SceneLayout.glow(of: scene("a", "A", colors: ["#ff7a3d", "#2f6bff"]))) == ["#ff7a3d", "#2f6bff"])
        let lights = [
            LightScene.Light(device: "1", set: ["color": "#ff0000"]),
            LightScene.Light(device: "2", set: ["on": false, "color": "#00ff00"]),
            LightScene.Light(device: "3", set: ["segments": ["#0000ff", "#ffffff", "#0000ff"]]),
        ]
        // Off is no colour, a ring gives each of its own, and one colour is named once.
        #expect(colours(SceneLayout.glow(of: scene("a", "A", lights: lights))) == ["#ff0000", "#0000ff", "#ffffff"])
        #expect(!SceneLayout.glow(of: scene("a", "A")).isLit)
    }

    @Test func aLookIsSaidInAFewWords() {
        let english = Locale(identifier: "en_GB")
        #expect(SceneLayout.said(["on": false], locale: english) == "Off")
        #expect(SceneLayout.said(["color": "#ff0000", "brightness": 80], locale: english) == "Colour · 80%")
        #expect(SceneLayout.said(["kelvin": 2700, "brightness": 40], locale: english) == "2,700 K · 40%")
        #expect(SceneLayout.said(["effect": "slow_fade"], locale: english) == "Slow fade")
        #expect(SceneLayout.said(["segments": ["#ff0000", "#00ff00", "#ff0000"]], locale: english) == "2 colours")
        #expect(SceneLayout.said(["segments": ["#ff0000", "#ff0000"]], locale: english) == "Colour")
        #expect(SceneLayout.said(["brightness": 30], locale: english) == "30%")
        #expect(SceneLayout.said([:], locale: english) == "On")
    }

    @Test func aLooksGlowIsNothingWhileItIsOff() {
        #expect(!SceneLayout.glow(showing: ["on": false, "color": "#ff0000"]).isLit)
        #expect(SceneLayout.glow(showing: ["color": "#ff0000"]).colors == ["#ff0000"])
        #expect(SceneLayout.glow(showing: ["kelvin": 2700]).isLit)
    }

    // ---- what the panel is about ----

    @Test func theBuilderIsAboutASceneAndItsRoomOrTheWholeHomeAndLeavesWhenEitherIsGone() {
        var snapshot = Snapshot(devices: [], groups: [.room("r", "Office", [])])
        snapshot.scenes = [scene("a", "Sunset"), scene("b", "Evening", group: "all")]
        let sunset = SceneLayout.subject(SceneTarget(scene: "a", group: "r"), in: snapshot)
        #expect(sunset?.title == "Sunset" && sunset?.about == "Office" && sunset?.group == "r")
        #expect(SceneLayout.subject(SceneTarget(scene: "b", group: "all"), in: snapshot)?.about == "Whole home")
        let fresh = SceneLayout.subject(.new(in: "r"), in: snapshot)
        #expect(fresh?.title == "New scene" && fresh?.scene == nil && fresh?.about == "Office")
        #expect(SceneLayout.subject(SceneTarget(scene: "gone", group: "r"), in: snapshot) == nil)
        #expect(SceneLayout.subject(.new(in: "gone"), in: snapshot) == nil)
    }

    @Test func aWriterThatIsNotSetUpSaysWhyAndWhereToPutItRight() {
        let writer = Integration(id: "claude", name: "Claude", status: "setup", message: "Add a Claude API key to write scenes.")
        #expect(SceneLayout.notSetUp(writer) == "Add a Claude API key to write scenes. It is under Claude in Settings.")
        var snapshot = Snapshot()
        #expect(SceneLayout.writer(in: snapshot) == nil)
        snapshot.integrations = [Integration(id: "hue", name: "Hue", status: "ok"), writer]
        #expect(SceneLayout.writer(in: snapshot)?.id == "claude")
    }

    @Test func theWriterIsAConnectionWithNoDevicesAndSaysWhatItDoes() {
        let snapshot = Snapshot(devices: [.light("a").made(by: "hue")])
        let writer = Integration(id: "claude", name: "Claude", status: "ok")
        #expect(SettingsLayout.connection(writer, in: snapshot).counts == "Writes scenes")
        #expect(SettingsLayout.connection(Integration(id: "esphome", name: "ESPHome", status: "ok"), in: snapshot).counts == "No devices yet")
    }

    @Test func theWritersKeyIsAHiddenFieldOfItsOwnAction() throws {
        let writer: Integration = try decode(
            """
            {"id":"claude","name":"Claude","status":"setup","message":"No key.","actions":[
              {"name":"saveKey","label":"Save key","fields":[{"name":"key","label":"Claude API key","secret":true}]}]}
            """)
        let field = try #require(writer.actions.first?.fields?.first)
        #expect(writer.actions.first?.name == "saveKey" && field.name == "key" && field.label == "Claude API key" && field.isSecret)
    }

    // ---- the draft ----

    @Test func aPaletteHoldsFiveColoursStartingWithTheNextOfTheListAndLosesOneAtATime() {
        var draft = SceneDraft()
        for index in 0..<5 { #expect(draft.addColor() == index) }
        #expect(draft.addColor() == nil)
        #expect(draft.colors == ["#ff7a3d", "#ffc37a", "#b06bff", "#2f6bff", "#19c37d"])
        draft.setColor("#000000", at: 1)
        draft.removeColor(at: 0)
        #expect(draft.colors == ["#000000", "#b06bff", "#2f6bff", "#19c37d"])
        draft.removeColor(at: 9)
        #expect(draft.colors.count == 4)
    }

    @Test func movingStartsAtHalfSpeedAndStillTakesItAway() {
        var draft = SceneDraft()
        #expect(!draft.moves)
        draft.move(true)
        #expect(draft.moves && draft.speed == 50)
        draft.speed = 80
        draft.move(true)
        #expect(draft.speed == 80)
        draft.move(false)
        #expect(!draft.moves && draft.speed == nil)
        #expect(SceneLayout.speedWord(0) == "slow" && SceneLayout.speedWord(33) == "slow")
        #expect(SceneLayout.speedWord(34) == "steady" && SceneLayout.speedWord(66) == "steady")
        #expect(SceneLayout.speedWord(67) == "quick" && SceneLayout.speedWord(100) == "quick")
    }

    @Test func aSceneNeedsANameAndALightToBeSavedAndWordsToBeWritten() {
        var draft = SceneDraft()
        #expect(!draft.canSave(kept: 1) && draft.saveHelp(kept: 1) == "Give it a name.")
        draft.name = "  Dusk "
        #expect(!draft.canSave(kept: 0) && draft.saveHelp(kept: 0) == "It has no lights yet.")
        #expect(draft.canSave(kept: 1) && draft.saveHelp(kept: 1) == nil)
        draft.name = "   "
        #expect(!draft.canSave(kept: 2))
        #expect(!draft.canWrite)
        draft.about = "  \n"
        #expect(!draft.canWrite)
        draft.about = "warm"
        #expect(draft.canWrite)
    }

    @Test func theWordsAreCutToTheLimitWholeCharactersOnly() {
        #expect(SceneLayout.limited("abcdef", to: 4) == "abcd")
        #expect(SceneLayout.limited("ab", to: 4) == "ab")
        // A family is one character of seven code points: it fits whole or not at all.
        #expect(SceneLayout.limited("a👨‍👩‍👧b", to: 5) == "a")
    }

    @Test func aSavedSceneIsSentWholeAndTheDraftOfAnewOneIsOpenedFromIt() throws {
        var draft = SceneDraft(
            scene(
                "a", "Sunset", colors: ["#ff7a3d"], about: "Slow", dynamic: 60,
                lights: [LightScene.Light(device: "d", set: ["color": "#ff0000"])]))
        #expect(draft.name == "Sunset" && draft.speed == 60 && draft.colors == ["#ff7a3d"] && draft.lights.count == 1)
        draft.name = " Dusk "
        draft.about = " warm "
        draft.brightness = 70
        let body = draft.body(group: "r", kept: draft.lights)
        #expect(
            body
                == .object([
                    "name": "Dusk", "group": "r", "about": "warm", "colors": ["#ff7a3d"],
                    "lights": [.object(["device": "d", "set": .object(["color": "#ff0000"])])], "brightness": 70,
                    "dynamic": .object(["speed": 60]),
                ]))
        draft.move(false)
        #expect(draft.body(group: "r", kept: []).objectValue?["dynamic"] == JSONValue.null)
        #expect(
            draft.wish(group: "r") == .object(["group": "r", "about": "warm", "colors": ["#ff7a3d"]]))
    }

    @Test func whatTheWriterOrTheLightsAsTheyAreGiveReplacesTheLooksAndKeepsThePaletteIfItBroughtNone() {
        var draft = SceneDraft()
        draft.colors = ["#111111"]
        draft.apply(SceneLooks(colors: nil, lights: [LightScene.Light(device: "d", set: ["on": false])]))
        #expect(draft.colors == ["#111111"] && draft.lights.map(\.device) == ["d"])
        draft.apply(SceneLooks(colors: ["#222222", "#333333"], lights: []))
        #expect(draft.colors == ["#222222", "#333333"] && draft.lights.isEmpty)
        draft.lights = [LightScene.Light(device: "k", set: [:])]
        draft.apply(SceneLooks())
        #expect(draft.lights.map(\.device) == ["k"])
    }

    // ---- setting the lights by hand ----

    /// A light that can show whatever a scene gives it: a white from 2000 to 6500 K, a colour, a ring of three
    /// segments and an effect; `without` names what it lacks.
    private func capable(
        _ id: String, name: String? = nil, parent: String? = nil, state: Values = [:], without: [String] = []
    ) -> Device {
        var capabilities: [String: Capability] = [
            "on": Capability(type: "boolean"), "brightness": Capability(type: "number", min: 1, max: 100, unit: "%"),
            "color": Capability(type: "color"), "kelvin": Capability(type: "number", min: 2000, max: 6500, unit: "K"),
            "segments": Capability(type: "colors", count: 3), "effect": Capability(type: "enum", values: ["none", "candle"]),
            "speed": Capability(type: "number", min: 0, max: 100),
        ]
        for key in without { capabilities[key] = nil }
        return Device(
            id: id, name: name ?? id, parent: parent, capabilities: capabilities,
            state: state.merging(["on": .bool(true)]) { current, _ in current })
    }

    /// An office with a lamp that has two parts, a desk light and a sensor and a humidifier that are no lights, and a
    /// bedroom whose light is not the office's.
    private var home: Snapshot {
        Snapshot(
            devices: [
                capable("lamp", name: "Floor lamp"), capable("ring", name: "Floor lamp ring", parent: "lamp"),
                capable("low", name: "Floor lamp lower light", parent: "lamp"), capable("desk", name: "Desk"),
                .sensor("s"), .humidifier("h"), capable("bed", name: "Bedside"), .plug("plug"),
            ],
            groups: [.room("r", "Office", ["lamp", "desk", "s", "h"]), .room("b", "Bedroom", ["bed"])])
    }

    @Test func aLampsPartIsNamedByWhatItIsAndItsEditorSaysWhoseItIs() {
        let all = SceneLayout.settable(in: "r", of: home)
        let named = { (id: String) in SceneLayout.name(of: all.first { $0.id == id }!, among: all) }
        #expect(named("ring") == "Ring" && named("low") == "Lower light")
        #expect(named("lamp") == "Floor lamp" && named("desk") == "Desk")
        let titled = { (id: String) in SceneLayout.title(of: all.first { $0.id == id }!, among: all) }
        #expect(titled("ring") == "Floor lamp · Ring" && titled("desk") == "Desk")
        // The tiles of the builder say the same.
        #expect(SceneDraft().looks(among: all).map(\.name) == ["Desk", "Floor lamp", "Ring", "Lower light"])
    }

    @Test func aSceneOfARoomMaySetEveryLightOfItALampBeforeItsPartsAndNothingElse() {
        #expect(SceneLayout.settable(in: "r", of: home).map(\.id) == ["desk", "lamp", "ring", "low"])
        #expect(SceneLayout.settable(in: "none", of: home).isEmpty)
        // The whole home: every light, never a plug, a sensor or a humidifier.
        #expect(SceneLayout.settable(in: "all", of: home).map(\.id) == ["bed", "desk", "lamp", "ring", "low"])
    }

    @Test func aNewWhiteColourRingOrEffectTakesTheLookThereWasButBrightnessAndTheLikeStay() {
        #expect(SceneLayout.relook(["color": "#ff0000", "brightness": 40], with: ["kelvin": 2700]) == ["kelvin": 2700, "brightness": 40])
        #expect(SceneLayout.relook(["kelvin": 2700], with: ["color": "#00ff00"]) == ["color": "#00ff00"])
        #expect(SceneLayout.relook(["color": "#ff0000"], with: ["segments": ["#111111", "#222222"]]) == ["segments": ["#111111", "#222222"]])
        #expect(SceneLayout.relook(["kelvin": 2700, "brightness": 40], with: ["effect": "candle"]) == ["effect": "candle", "brightness": 40])
        // A change that is not a look leaves the look.
        #expect(SceneLayout.relook(["color": "#ff0000", "brightness": 40], with: ["brightness": 70]) == ["color": "#ff0000", "brightness": 70])
        #expect(SceneLayout.relook(["color": "#ff0000"], with: ["speed": 30]) == ["color": "#ff0000", "speed": 30])
    }

    @Test func aLookIsNeverSwitchedOffByTheControlsAndSetsOnlyWhatTheyChange() {
        #expect(SceneLayout.relook(["color": "#ff0000"], with: ["on": true, "brightness": 10]) == ["color": "#ff0000", "brightness": 10])
        #expect(SceneLayout.relook([:], with: ["on": false]) == [:])
    }

    @Test func aLightAsItIsNowIsALookOfItsEffectElseItsRingElseItsWhiteElseItsColour() {
        func asItIs(_ state: Values) -> Values { SceneLayout.asItIs(capable("a", state: state)) }
        let ring: JSONValue = ["#111111", "#222222"]
        #expect(asItIs(["brightness": 60, "color": "#ff0000", "effect": "candle"]) == ["effect": "candle", "brightness": 60])
        #expect(asItIs(["brightness": 60, "color": "#ff0000", "effect": "none"]) == ["color": "#ff0000", "brightness": 60])
        #expect(asItIs(["brightness": 60, "color": "#ff0000", "segments": ring]) == ["segments": ring, "brightness": 60])
        #expect(asItIs(["brightness": 60, "color": "#ff0000", "kelvin": 2700]) == ["kelvin": 2700, "brightness": 60])
        #expect(asItIs(["color": "#00ff00"]) == ["color": "#00ff00"])
        #expect(asItIs([:]) == [:])
    }

    @Test func aLookIsTheStateItsControlsShowLitWithWhatIsNotSaidAtItsStart() {
        let state = SceneLayout.asState(["color": "#ff0000"])
        #expect(state.on && state.brightness == 100 && state.color == "#ff0000" && state.effect == "none" && state.speed == 50)
        #expect(state["kelvin"] == nil && state["segments"] == nil)
        let set = SceneLayout.asState(["kelvin": 2700, "brightness": 30, "effect": "candle", "speed": 80])
        #expect(set.kelvin == 2700 && set.brightness == 30 && set.effect == "candle" && set.speed == 80)
    }

    @Test func aLightIsLitOffOrLeftAsItIsByWhatTheSceneSaysOfIt() {
        #expect(SceneLayout.place(of: nil) == .left)
        #expect(SceneLayout.place(of: ["on": false]) == .off)
        #expect(SceneLayout.place(of: ["color": "#ff0000"]) == .lit)
        #expect(SceneLayout.place(of: [:]) == .lit)
        #expect(ScenePlace.allCases.map(\.label) == ["Lit", "Off", "Left as it is"])
    }

    @Test func everyLightATileAndOneWithoutALookSaysItIsLeftAsItIs() {
        let all = SceneLayout.settable(in: "r", of: home)
        var draft = SceneDraft()
        draft.lights = [
            LightScene.Light(device: "desk", set: ["color": "#ff0000", "brightness": 80]),
            LightScene.Light(device: "ring", set: ["on": false]),
        ]
        let looks = draft.looks(among: all)
        #expect(looks.map(\.id) == ["desk", "lamp", "ring", "low"])
        #expect(looks.map(\.about) == ["Colour · 80%", "Left as it is", "Off", "Left as it is"])
        #expect(looks.map(\.place) == [.lit, .left, .off, .left])
        #expect(looks[0].glow.colors == ["#ff0000"] && !looks[1].glow.isLit && !looks[2].glow.isLit)
    }

    private func device(_ id: String, in all: [Device]) throws -> Device { try #require(all.first { $0.id == id }) }

    @Test func aLampSwitchedOffTakesItsPartsLooksAlongBothLitAndOff() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let lamp = try device("lamp", in: all)
        var draft = SceneDraft()
        draft.lights = [
            LightScene.Light(device: "ring", set: ["color": "#00ff00"]), LightScene.Light(device: "low", set: ["on": false]),
            LightScene.Light(device: "desk", set: ["kelvin": 2700]),
        ]
        draft.put(lamp, ["on": false], among: all)
        #expect(Set(draft.lights.map(\.device)) == ["lamp", "desk"])
        #expect(draft.look(of: lamp, among: all) == ["on": false])
        // The same with the look it keeps while it is off.
        draft.lights = [LightScene.Light(device: "ring", set: ["color": "#00ff00"])]
        draft.place(.off, of: lamp, among: all)
        #expect(draft.lights.map(\.device) == ["lamp"])
    }

    @Test func aLampsNewLookCoversItsPartsLitLooksNotOneSwitchedOffAndABrightnessChangeCoversNothing() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let lamp = try device("lamp", in: all)
        var draft = SceneDraft()
        draft.lights = [
            LightScene.Light(device: "ring", set: ["color": "#00ff00"]), LightScene.Light(device: "low", set: ["on": false]),
            LightScene.Light(device: "desk", set: ["kelvin": 2700]), LightScene.Light(device: "lamp", set: ["color": "#0000ff"]),
        ]
        // A brightness change is no look of its own: the parts stay.
        draft.relook(lamp, ["brightness": 50], among: all)
        #expect(Set(draft.lights.map(\.device)) == ["ring", "low", "desk", "lamp"])
        #expect(draft.look(of: lamp, among: all) == ["color": "#0000ff", "brightness": 50])
        // A new white, colour, ring or effect covers the parts that are lit; the one that is off stays off.
        draft.relook(lamp, ["color": "#ff0000"], among: all)
        #expect(Set(draft.lights.map(\.device)) == ["low", "desk", "lamp"])
        #expect(draft.look(of: try device("low", in: all), among: all) == ["on": false])
        #expect(draft.look(of: lamp, among: all) == ["color": "#ff0000", "brightness": 50])
        // Put the way a tap on Lit does: the look it already has covers the parts too.
        draft.lights.append(LightScene.Light(device: "ring", set: ["kelvin": 3000]))
        draft.put(lamp, ["color": "#ff0000"], among: all)
        #expect(draft.look(of: try device("ring", in: all), among: all) == nil)
        #expect(draft.look(of: try device("low", in: all), among: all) == ["on": false])
    }

    @Test func aPartGivenALookTakesTheLampsOwnAwayAndALitPartTakesAwayALampSwitchedOff() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let ring = try device("ring", in: all)
        let low = try device("low", in: all)
        let lamp = try device("lamp", in: all)
        var draft = SceneDraft()
        draft.lights = [LightScene.Light(device: "lamp", set: ["color": "#ff0000", "brightness": 50])]
        // A look for a part takes the lamp's look away, but not its brightness.
        draft.put(ring, ["kelvin": 3000], among: all)
        #expect(draft.look(of: lamp, among: all) == ["brightness": 50])
        #expect(draft.look(of: ring, among: all) == ["kelvin": 3000])
        // A part that is only off, or only dimmed, leaves the lamp's look as it is.
        draft.put(lamp, ["color": "#ff0000"], among: all)
        draft.put(low, ["on": false], among: all)
        draft.put(ring, ["brightness": 40], among: all)
        #expect(draft.look(of: lamp, among: all) == ["color": "#ff0000"])
        #expect(draft.look(of: low, among: all) == ["on": false])
        // A part that is lit lights its lamp: an entry that says Off goes.
        draft.lights = [LightScene.Light(device: "lamp", set: ["on": false])]
        draft.put(low, ["brightness": 40], among: all)
        #expect(draft.look(of: lamp, among: all) == nil)
        #expect(draft.look(of: low, among: all) == ["brightness": 40])
        // Left as it is is no look: a lamp that is off stays so.
        draft.lights = [LightScene.Light(device: "lamp", set: ["on": false])]
        draft.put(low, nil, among: all)
        #expect(draft.look(of: lamp, among: all) == ["on": false])
    }

    @Test func aLooksLightsAreShownAsTheyAreSetAndALightLeftAsItIsShowsNothing() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let desk = try #require(all.first { $0.id == "desk" })
        var draft = SceneDraft()
        draft.brightness = 60
        let shown = draft.put(desk, ["color": "#ff0000"], among: all)
        #expect(shown == .object(["lights": [.object(["device": "desk", "set": .object(["color": "#ff0000"])])], "brightness": 60]))
        #expect(draft.put(desk, nil, among: all) == nil)
    }

    @Test func aTapOnLitTakesTheLightAsItIsNowOnlyWhileTheSceneHasNoLookForIt() throws {
        let office = Snapshot(
            devices: [capable("desk", name: "Desk", state: ["brightness": 30, "color": "#00ff00"])],
            groups: [.room("r", "Office", ["desk"])])
        let all = SceneLayout.settable(in: "r", of: office)
        let desk = try #require(all.first)
        var draft = SceneDraft()
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["color": "#00ff00", "brightness": 30])
        draft.relook(desk, ["color": "#ff0000"], among: all)
        draft.place(.off, of: desk, among: all)
        // Off keeps what it showed, and lit brings that back, not the light as it is now.
        #expect(draft.look(of: desk, among: all) == ["color": "#ff0000", "brightness": 30, "on": false])
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["color": "#ff0000", "brightness": 30])
        draft.relook(desk, ["kelvin": 2700], among: all)
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["kelvin": 2700, "brightness": 30])
        draft.place(.left, of: desk, among: all)
        #expect(draft.lights.isEmpty)
        // Off with no look at all is only off, and lit from it takes the light as it is.
        draft.place(.off, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["on": false])
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == [:])
    }

    @Test func aChangeFromTheControlsRelooksTheLightAndIsShownOnIt() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let desk = try #require(all.first { $0.id == "desk" })
        var draft = SceneDraft()
        draft.lights = [LightScene.Light(device: "desk", set: ["color": "#ff0000", "brightness": 40])]
        let shown = draft.relook(desk, ["kelvin": 2700], among: all)
        #expect(draft.look(of: desk, among: all) == ["kelvin": 2700, "brightness": 40])
        #expect(shown == draft.trial(of: draft.lights))
    }

    @Test func onlyTheLooksOfLightsStillInTheRoomAreKeptAndSaveCountsThose() {
        let all = SceneLayout.settable(in: "r", of: home)
        var draft = SceneDraft()
        draft.name = "Dusk"
        draft.lights = [
            LightScene.Light(device: "desk", set: ["color": "#ff0000"]), LightScene.Light(device: "gone", set: ["color": "#ff0000"]),
            LightScene.Light(device: "bed", set: ["color": "#ff0000"]),
        ]
        #expect(draft.kept(among: all).map(\.device) == ["desk"])
        #expect(draft.canSave(kept: draft.kept(among: all).count))
        draft.lights = [LightScene.Light(device: "gone", set: [:])]
        #expect(draft.kept(among: all).isEmpty && draft.saveHelp(kept: 0) == "It has no lights yet.")
    }

    @Test func theLightsHelpSaysWhatCanBeDone() {
        #expect(SceneLayout.lightsHelp(kept: 0, hasWriter: true) == "Nothing yet. Have the scene written, take the lights as they are, or tap a light to set it.")
        #expect(SceneLayout.lightsHelp(kept: 0, hasWriter: false) == "Nothing yet. Take the lights as they are, or tap a light to set it.")
        #expect(SceneLayout.lightsHelp(kept: 2, hasWriter: false) == "Take the lights as they are, or tap a light to set it.")
    }

    @Test func theControlsOfALitLightAreAboutTheLookNotTheLight() throws {
        let desk = Device.light("desk", name: "Desk", on: false, brightness: 90, color: "#00ff00")
        let target = SceneLayout.target(desk, set: ["color": "#ff0000", "brightness": 30])
        #expect(target.ref == .device("desk") && target.lit && target.state.color == "#ff0000" && target.state.brightness == 30)
        let model = SheetLayout.controls(for: target, name: "Desk in this scene")
        #expect(model.name == "Desk in this scene" && model.isOn)
    }

    // ---- what a review of the page found ----

    @Test func noEffectStaysInTheLookAndIsSentToEndAnEffectButIsNoLookAnywhere() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let lamp = try device("lamp", in: all)
        #expect(SceneLayout.relook(["effect": "candle", "brightness": 40], with: ["effect": "none"]) == ["effect": "none", "brightness": 40])
        // It is no look: not a lively one, not one that covers parts, not a word of a tile.
        #expect(!SceneLayout.lively(["effect": "none"]) && SceneLayout.lively(["effect": "candle"]))
        #expect(!SceneLayout.looked(["effect": "none"]) && SceneLayout.looked(["effect": "candle"]))
        #expect(!SceneLayout.looked(["color": "#ff0000", "on": false]) && SceneLayout.looked(["kelvin": 2700]))
        #expect(SceneLayout.said(["effect": "none", "brightness": 40], locale: Locale(identifier: "en_GB")) == "40%")
        var draft = SceneDraft()
        draft.lights = [LightScene.Light(device: "ring", set: ["color": "#00ff00"]), LightScene.Light(device: "lamp", set: ["effect": "candle"])]
        let sent = draft.relook(lamp, ["effect": "none"], among: all)
        #expect(draft.look(of: lamp, among: all) == ["effect": "none"])
        #expect(draft.look(of: try device("ring", in: all), among: all) == ["color": "#00ff00"])
        // What is shown on the light says none, which ends the effect there.
        #expect(sent == .object(["lights": [.object(["device": "lamp", "set": .object(["effect": "none"])])], "brightness": 100]))
        // A light as it is now does not take "none" for a look.
        #expect(SceneLayout.asItIs(capable("a", state: ["effect": "none"])) == [:])
    }

    @Test func aLookIsFittedToItsLightBeforeItIsKept() throws {
        var readOnly = capable("r")
        readOnly.capabilities["color"] = Capability(type: "color", access: "r")
        let bulb = capable("b", without: ["color", "segments", "effect", "speed"])
        #expect(SceneLayout.suited(bulb, ["color": "#ff0000", "segments": ["#111111"], "effect": "candle", "brightness": 40, "kelvin": 3000])
            == ["brightness": 40, "kelvin": 3000])
        #expect(SceneLayout.suited(readOnly, ["color": "#ff0000", "kelvin": 3000]) == ["kelvin": 3000])
        // A white within its range.
        #expect(SceneLayout.suited(bulb, ["kelvin": 9000]).kelvin == 6500)
        #expect(SceneLayout.suited(bulb, ["kelvin": 1000]).kelvin == 2000)
        #expect(SceneLayout.suited(bulb, ["kelvin": 2700]).kelvin == 2700)
        // Off stays off, with what else it says.
        #expect(SceneLayout.suited(bulb, ["on": false, "color": "#ff0000"]) == ["on": false])
        // In the draft, and as it is shown on the light.
        let all = [bulb]
        var draft = SceneDraft()
        let sent = draft.put(bulb, ["color": "#ff0000", "kelvin": 9000], among: all)
        #expect(draft.look(of: bulb, among: all) == ["kelvin": 6500])
        #expect(sent == .object(["lights": [.object(["device": "b", "set": .object(["kelvin": 6500])])], "brightness": 100]))
        // The light as it is now, taken as it can be set.
        #expect(SceneLayout.asItIs(capable("c", state: ["color": "#00ff00", "brightness": 30], without: ["color"])) == ["brightness": 30])
    }

    @Test func offKeepsTheLooksOfTheLightForWhenItIsLitAgainAndOnlyNoLookAtAllTakesTheLightAsItIs() throws {
        let all = SceneLayout.settable(in: "r", of: home)
        let desk = try device("desk", in: all)
        var draft = SceneDraft()
        draft.lights = [LightScene.Light(device: "desk", set: ["kelvin": 2700, "brightness": 40])]
        let off = draft.place(.off, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["kelvin": 2700, "brightness": 40, "on": false])
        #expect(SceneLayout.said(draft.look(of: desk, among: all) ?? [:]) == "Off" && SceneLayout.place(of: draft.look(of: desk, among: all)) == .off)
        #expect(off == draft.trial(of: draft.lights))
        // Lit again: its look, without the "off".
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == ["kelvin": 2700, "brightness": 40])
        // Left as it is, and then lit: there is no look to bring back, so it takes the light as it is (here: nothing said).
        draft.place(.left, of: desk, among: all)
        draft.place(.lit, of: desk, among: all)
        #expect(draft.look(of: desk, among: all) == [:])
    }

    @Test func aWhiteOrARingStartsTheColourFieldFromItsOwnColourSoPaintingSomeSegmentsLeavesTheRestAsTheyWere() throws {
        // chroma-js's own values for these temperatures.
        #expect(SceneLayout.white(kelvin: 1500) == "#ff6b00" && SceneLayout.white(kelvin: 2000) == "#ff8b14")
        #expect(SceneLayout.white(kelvin: 2700) == "#ffaa57" && SceneLayout.white(kelvin: 4000) == "#ffd0a4")
        #expect(SceneLayout.white(kelvin: 6500) == "#fffafe" && SceneLayout.white(kelvin: 10000) == "#ccdcff")
        #expect(SceneLayout.asState(["kelvin": 2700]).color == "#ffaa57")
        #expect(SceneLayout.asState(["segments": ["#111111", "#222222", "#333333"]]).color == "#111111")
        // A colour of its own wins.
        #expect(SceneLayout.asState(["color": "#ff0000", "kelvin": 2700]).color == "#ff0000")
        #expect(SceneLayout.asState([:]).color == nil)
        // So a ring with a white has the segments that are not painted in that white, not in a default.
        let ring = capable("ring", name: "Ring")
        let white = SheetLayout.controls(for: SceneLayout.target(ring, set: ["kelvin": 2700]), name: "Ring")
        #expect(white.segments == ["#ffaa57", "#ffaa57", "#ffaa57"] && white.color == "#ffaa57")
        let painted = SheetLayout.controls(for: SceneLayout.target(ring, set: ["segments": ["#111111", "#222222", "#333333"]]), name: "Ring")
        #expect(painted.segments == ["#111111", "#222222", "#333333"] && painted.color == "#111111")
        let none = SheetLayout.controls(for: SceneLayout.target(ring, set: [:]), name: "Ring")
        #expect(none.segments == ["#ffffff", "#ffffff", "#ffffff"])
    }

    // ---- where the scenes are shown ----

    @Test func aRoomsPanelAndTheWholeHomesHaveScenesUnderTheirBrightnessAndALightsHasNone() throws {
        func scenes(_ ref: TargetRef) throws -> [String?] {
            let snapshot = home
            let model = SheetLayout.sheet(for: try #require(Targets.resolve(ref, in: snapshot)), in: snapshot)
            return model.controls.map(\.scenes)
        }
        #expect(try scenes(.group("r")).first == "r")
        #expect(try scenes(.all).first == "all")
        #expect(try scenes(.device("desk")).allSatisfy { $0 == nil })
        // Only the first block of a room's controls: not its lamps' parts or effects after it.
        #expect(try scenes(.group("r")).dropFirst().allSatisfy { $0 == nil })
    }
}
