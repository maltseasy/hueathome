import Foundation
import Testing
@testable import HueAtHome

/// Scene collections (web/Collections.jsx) and the steps an automation has for one (web/Automations.jsx): what is
/// said of them, and that saving one from the form sends the step it was.
struct CollectionsLayoutTests {
    private var home: Snapshot {
        var snapshot = Snapshot(
            devices: [.light("a", name: "Desk"), .light("c", name: "Mirror")],
            groups: [.room("r", "Bedroom", ["a"]), .room("b", "Bathroom", ["c"])])
        snapshot.scenes = [
            LightScene(id: "s2", name: "Tokyo", group: "r", colors: ["#ff0000", "#0000ff"]),
            LightScene(id: "s1", name: "Evening", group: "r", colors: ["#ff8800"]),
            LightScene(id: "s3", name: "Kept", group: "all", colors: ["#00ff00"]),
            LightScene(id: "s4", name: "Steam", group: "b", colors: ["#ffffff"]),
        ]
        snapshot.collections = [
            SceneCollection(
                id: "k", name: "Upstairs", groups: ["r"], along: ["b"],
                scenes: [.init(scene: "s1"), .init(name: "Bright", set: ["kelvin": 2700, "brightness": 100])], pickedBy: ["a"])
        ]
        return snapshot
    }

    private func pressed(_ action: JSONValue) -> Automation {
        Automation(id: "p", name: "x", enabled: true, when: .init(button: "a", press: "single"), actions: [action])
    }

    @Test func aSnapshotHasItsCollectionsAndAChangeFoldsIn() throws {
        let json = """
            {"collections": [{"id": "k", "name": "Upstairs", "groups": ["r"], "along": ["b"], "pickedBy": ["p"],
              "scenes": [{"scene": "s1"}, {"name": "Relax", "set": {"kelvin": 2200, "brightness": 56}}]}]}
            """
        var snapshot = try JSONDecoder().decode(Snapshot.self, from: Data(json.utf8))
        let collection = try #require(snapshot.collections.first)
        #expect(collection.groups == ["r"] && collection.along == ["b"] && collection.pickedBy == ["p"])
        #expect(collection.scenes.map(\.id) == ["s1", "white:Relax"] && collection.scenes[1].set?.kelvin == 2200)
        let gone = try JSONDecoder().decode(DocumentChange.self, from: Data(#"{"type": "collections", "id": "k", "value": null}"#.utf8))
        snapshot.apply(gone)
        #expect(snapshot.collections.isEmpty)
    }

    @Test func aStepForACollectionSaysWhatItDoesThere() {
        func says(_ action: JSONValue) -> String {
            AutomationsLayout.steps(pressed(action)).map { AutomationsLayout.doesText($0, in: home) }.joined()
        }
        #expect(says(["collection": "k", "set": [:]]) == "Picks Upstairs")
        #expect(says(["collection": "gone", "set": [:]]) == "Picks A deleted collection")
        #expect(says(["collection": "picked", "set": [:], "scene": "next"]) == "Where picked next scene")
        #expect(says(["collection": "picked", "set": [:], "keep": "new"]) == "Where picked kept as a scene")
        #expect(says(["collection": "picked", "set": [:], "dim": -20]) == "Where picked dimmer by 20%")
        #expect(says(["collection": "k", "set": ["on": true], "toggle": true]) == "Upstairs on and off")
        #expect(AutomationsLayout.picked(by: "a", in: home) == "Picked: Upstairs" && AutomationsLayout.picked(by: "c", in: home) == nil)
        // The armed button counts the automations a collection takes along.
        let lost = SheetLayout.alsoDeletes([pressed(["collection": "k", "set": [:]])], ["k"])
        #expect(lost == "Tap again: also deletes 1 automation")
    }

    /// The form must send a collection's step as it was: a press saved unchanged from the app would else become
    /// another command.
    @Test func everyStepOfAPadIsSavedFromTheFormAsItWas() throws {
        let all = AutomationForm.everywhere(home)
        let steps: [(JSONValue, String)] = [
            (["collection": "k", "set": [:]], "Picks Upstairs"),
            (["collection": "k", "set": ["on": true], "toggle": true], "Upstairs on and off"),
            (["collection": "picked", "set": [:], "scene": "next"], "Where picked next scene"),
            (["collection": "picked", "set": [:], "scene": "previous"], "Where picked previous scene"),
            (["collection": "picked", "set": [:], "dim": -20], "Where picked dimmer"),
            (["collection": "picked", "set": [:], "keep": "new"], "Where picked kept as a scene"),
            (["collection": "picked", "set": ["on": true], "scene": "random"], "Where picked random scene"),
            (["collection": "picked", "set": ["on": true, "brightness": 1, "kelvin": 2000]], "Where picked nightlight"),
        ]
        for (action, name) in steps {
            let saved = pressed(action)
            #expect(AutomationsLayout.isSimple(saved))
            let form = AutomationForm(saved, places: all)
            #expect(form.suggestedName(all) == name)
            guard case .object(let body)? = form.body(all) else {
                Issue.record("no body for \(name)")
                continue
            }
            #expect(body["actions"] == .array([action]))
        }
        // A scene of its own by an id, as nothing here makes one, is left to the API.
        #expect(!AutomationsLayout.isSimple(pressed(["collection": "k", "set": [:], "scene": "s1"])))
    }

    @Test func aCollectionsOwnWaysAreOfferedOnlyAtACollection() {
        var form = AutomationForm(press: ButtonPress(button: "a", press: "double"), in: home)
        #expect(form.ways.count == 5)
        form.aim("collection:k")
        #expect(form.way == .toggle && form.ways.count == 9)
        form.way = .next
        // The one a button has picked is not picked again; aimed at a room, a step in a collection is on and off.
        form.aim(AutomationForm.picked)
        #expect(form.way == .next && !form.ways.contains(.pick) && form.ways.count == 8 && !form.switchesOn)
        form.aim("group:r")
        #expect(form.way == .toggle && form.own == nil)
        // At a time there is no button to have picked one.
        #expect(AutomationForm.collections(home, pressed: false).map(\.value) == ["collection:k"])
        #expect(AutomationForm.collections(home).map(\.label) == ["Where picked", "Upstairs"])
    }

    @Test func aCollectionIsListedAndItsFormSendsItsRoomsAndScenesInOrder() throws {
        let row = try #require(CollectionsLayout.rows(home).first)
        #expect(row.count == "2" && row.unit == "scenes" && row.rooms == "Bedroom · Bathroom follows along")
        #expect(row.detail == "Picked on Desk · Evening, Bright")
        var form = CollectionForm(home.collections[0])
        // Its rooms' other scenes by name, then the whites it has not got.
        #expect(form.more(in: home).prefix(2).map(\.id) == ["s2", "white:Daylight"])
        #expect(!form.more(in: home).contains { $0.id == "white:Bright" || $0.id == "s4" })
        #expect(form.followers(home).map(\.value) == ["b"])
        form.scenes.append(.init(scene: "s3"))
        form.move(2, by: -1)
        form.move(0, by: -1)
        #expect(form.scenes.map(\.id) == ["s1", "s3", "white:Bright"])
        #expect(
            form.body
                == .object([
                    "name": "Upstairs", "groups": ["r"], "along": ["b"],
                    "scenes": [["scene": "s1"], ["scene": "s3"], ["name": "Bright", "set": ["kelvin": 2700, "brightness": 100]]],
                ]))
        // A room it switches no longer follows along; its scenes go with a room, but not one of the whole home.
        form.choose(rooms: ["r", "b"], in: home)
        #expect(form.groups == ["r", "b"] && form.along.isEmpty)
        form.choose(rooms: ["b"], in: home)
        #expect(form.scenes.map(\.id) == ["s3", "white:Bright"])
        // The whole home stands alone, and a room chosen after it takes its place.
        form.choose(rooms: ["all", "b"], in: home)
        #expect(form.groups == ["all"] && form.whole)
        form.choose(rooms: ["all", "r"], in: home)
        #expect(form.groups == ["r"] && form.canSave)
        form.name = " "
        #expect(!form.canSave)
    }
}

/// A step is written here as the server keeps it.
extension JSONValue: ExpressibleByDictionaryLiteral {
    public init(dictionaryLiteral elements: (String, JSONValue)...) {
        self = .object(Dictionary(elements) { _, last in last })
    }
}
