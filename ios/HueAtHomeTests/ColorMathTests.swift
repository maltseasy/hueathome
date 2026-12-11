import Foundation
import Testing
@testable import HueAtHome

struct ColorMathTests {
    @Test func theSixCornersOfTheColourRangeAreThePureColours() {
        let corners = [0: "#ff0000", 60: "#ffff00", 120: "#00ff00", 180: "#00ffff", 240: "#0000ff", 300: "#ff00ff"]
        for (hue, hex) in corners {
            #expect(ColorMath.hex(HueSaturation(hue: hue, saturation: 1)) == hex)
        }
    }

    @Test func noSaturationIsWhite() {
        #expect(ColorMath.hex(HueSaturation(hue: 200, saturation: 0)) == "#ffffff")
    }

    @Test func aColourAlwaysHasItsLargestChannelAt255() throws {
        for hue in stride(from: 0, to: 360, by: 7) {
            for saturation in [0.1, 0.5, 0.83, 1] {
                let hex = ColorMath.hex(HueSaturation(hue: hue, saturation: saturation))
                let (red, green, blue) = try #require(ColorMath.rgb(hex))
                #expect(max(red, green, blue) == 1)
            }
        }
    }

    @Test(arguments: ["#ff5a4d", "#ff9a3c", "#ffd23c", "#5bd66b", "#3cc8d8", "#4d7cff", "#9b5cff", "#ff5cb8"])
    func aPresetSurvivesTheTripThroughTheFieldToWithinOneStep(preset: String) throws {
        let position = try #require(ColorMath.hueSaturation(preset))
        let back = try #require(ColorMath.rgb(ColorMath.hex(position)))
        let (red, green, blue) = try #require(ColorMath.rgb(preset))
        // The preset's largest channel is scaled to 255, as the server does; its hue and saturation stay.
        let top = max(red, green, blue)
        #expect(abs(back.red - red / top) < 0.02)
        #expect(abs(back.green - green / top) < 0.02)
        #expect(abs(back.blue - blue / top) < 0.02)
    }

    @Test func aDimColourReadsAsTheSameHueAndSaturation() {
        #expect(ColorMath.hueSaturation("#800000") == HueSaturation(hue: 0, saturation: 1))
        #expect(ColorMath.hueSaturation("#000000") == HueSaturation(hue: 0, saturation: 0))
        #expect(ColorMath.hueSaturation("#7f7f7f") == HueSaturation(hue: 0, saturation: 0))
    }

    @Test func textThatIsNotAColourIsRefused() {
        #expect(ColorMath.rgb("ff0000") == nil)
        #expect(ColorMath.rgb("#ff00") == nil)
        #expect(ColorMath.rgb("#gg0000") == nil)
        #expect(ColorMath.hueSaturation("red") == nil)
    }

    // ---- the field ----

    @Test func hueRunsAcrossTheFieldAndSaturationUpItsHeight() {
        #expect(ColorMath.field(x: 0, y: 0) == HueSaturation(hue: 0, saturation: 1))
        #expect(ColorMath.field(x: 1, y: 0) == HueSaturation(hue: 359, saturation: 1))
        #expect(ColorMath.field(x: 0.5, y: 0.5) == HueSaturation(hue: 180, saturation: 0.5))
    }

    @Test func theBottomOfTheFieldIsPaleButNeverWhite() {
        #expect(ColorMath.field(x: 0.3, y: 1).saturation == ColorMath.palest)
        #expect(ColorMath.hex(ColorMath.field(x: 0.3, y: 1)) != "#ffffff")
    }

    @Test func aTouchOutsideTheFieldPicksItsEdge() {
        #expect(ColorMath.field(x: -0.4, y: -2) == HueSaturation(hue: 0, saturation: 1))
        #expect(ColorMath.field(x: 3, y: 5) == HueSaturation(hue: 359, saturation: ColorMath.palest))
    }

    @Test func thePinSitsWhereItsColourWasPicked() {
        for (x, y) in [(0.1, 0.2), (0.5, 0.5), (0.9, 0.8)] {
            let place = ColorMath.place(of: ColorMath.field(x: x, y: y))
            #expect(abs(place.x - x) < 0.01)
            #expect(abs(place.y - y) < 0.01)
        }
    }
}
