import Foundation
import Testing
@testable import HueAtHome

struct ColorMathTests {
    @Test func theSixCornersOfTheWheelAreThePureColours() {
        let corners = [0: "#ff0000", 60: "#ffff00", 120: "#00ff00", 180: "#00ffff", 240: "#0000ff", 300: "#ff00ff"]
        for (hue, hex) in corners {
            #expect(ColorMath.hex(HueSaturation(hue: hue, saturation: 1)) == hex)
        }
    }

    @Test func theCentreOfTheWheelIsWhite() {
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
    func aPresetSurvivesTheTripThroughTheWheelToWithinOneStep(preset: String) throws {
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

    // ---- the disc ----

    @Test func redIsAtTheTopAndHueRunsClockwise() {
        let diameter: CGFloat = 200
        #expect(ColorMath.pick(at: CGPoint(x: 100, y: 0), diameter: diameter) == HueSaturation(hue: 0, saturation: 1))
        #expect(ColorMath.pick(at: CGPoint(x: 200, y: 100), diameter: diameter) == HueSaturation(hue: 90, saturation: 1))
        #expect(ColorMath.pick(at: CGPoint(x: 100, y: 200), diameter: diameter) == HueSaturation(hue: 180, saturation: 1))
        #expect(ColorMath.pick(at: CGPoint(x: 0, y: 100), diameter: diameter) == HueSaturation(hue: 270, saturation: 1))
    }

    @Test func distanceFromTheCentreIsSaturationInHundredths() {
        #expect(ColorMath.pick(at: CGPoint(x: 100, y: 100), diameter: 200).saturation == 0)
        #expect(ColorMath.pick(at: CGPoint(x: 100, y: 67), diameter: 200).saturation == 0.33)
    }

    @Test func aTouchOutsideTheDiscPicksItsEdge() {
        #expect(ColorMath.pick(at: CGPoint(x: 100, y: -80), diameter: 200) == HueSaturation(hue: 0, saturation: 1))
    }

    @Test func theHandleSitsWhereItsColourWasPicked() {
        let diameter: CGFloat = 300
        for point in [CGPoint(x: 150, y: 30), CGPoint(x: 240, y: 150), CGPoint(x: 90, y: 210), CGPoint(x: 150, y: 150)] {
            let position = ColorMath.position(of: ColorMath.pick(at: point, diameter: diameter), diameter: diameter)
            #expect(abs(position.x - point.x) < 3)
            #expect(abs(position.y - point.y) < 3)
        }
    }
}
