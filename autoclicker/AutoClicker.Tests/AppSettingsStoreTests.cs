using Xunit;

namespace AutoClicker.Tests;

public class AppSettingsStoreTests
{
    [Fact]
    public void EmptyObjectGivesDefaults()
    {
        var settings = AppSettingsStore.FromJson("{}");

        Assert.Equal(500m, settings.IntervalMs);
        Assert.Equal(1, settings.ClicksPerTick);
        Assert.Equal(5, settings.HotkeyFKeyIndex);
        Assert.Equal(6, settings.StopHotkeyFKeyIndex);
        Assert.Empty(settings.Points);
        Assert.Empty(settings.Presets);
    }

    [Fact]
    public void NullJsonGivesDefaults()
    {
        var settings = AppSettingsStore.FromJson("null");

        Assert.Equal(500m, settings.IntervalMs);
    }

    [Fact]
    public void LegacyFixedPositionMapsToUsePoints()
    {
        var settings = AppSettingsStore.FromJson("""{ "FixedPosition": true }""");

        Assert.True(settings.UsePoints);
    }

    [Fact]
    public void UsePointsWinsOverLegacyFixedPosition()
    {
        var settings = AppSettingsStore.FromJson("""{ "FixedPosition": true, "UsePoints": false }""");

        Assert.False(settings.UsePoints);
    }

    [Fact]
    public void LegacyFixedCoordinatesBecomeOnePoint()
    {
        var settings = AppSettingsStore.FromJson("""{ "FixedX": 120, "FixedY": 340 }""");

        var point = Assert.Single(settings.Points);
        Assert.Equal(120, point.X);
        Assert.Equal(340, point.Y);
    }

    [Fact]
    public void SavedPointsAreKeptOverLegacyCoordinates()
    {
        var settings = AppSettingsStore.FromJson(
            """{ "FixedX": 1, "FixedY": 2, "Points": [ { "X": 10, "Y": 20 }, { "X": 30, "Y": 40 } ] }""");

        Assert.Equal(2, settings.Points.Count);
        Assert.Equal(10, settings.Points[0].X);
    }

    [Fact]
    public void OutOfRangeValuesAreClamped()
    {
        var settings = AppSettingsStore.FromJson(
            """{ "ClicksPerTick": 0, "TimeLimitSeconds": -5, "StopHotkeyFKeyIndex": 12 }""");

        Assert.Equal(1, settings.ClicksPerTick);
        Assert.Equal(0, settings.TimeLimitSeconds);
        Assert.Equal(6, settings.StopHotkeyFKeyIndex);
    }

    [Fact]
    public void PresetsAreNormalized()
    {
        var settings = AppSettingsStore.FromJson(
            """{ "Presets": [ { "Name": "  ", "ClicksPerTick": -1, "Points": null } ] }""");

        var preset = Assert.Single(settings.Presets);
        Assert.Equal("Preset", preset.Name);
        Assert.Equal(1, preset.ClicksPerTick);
        Assert.NotNull(preset.Points);
    }

    [Fact]
    public void NullListsBecomeEmpty()
    {
        var settings = AppSettingsStore.FromJson("""{ "Points": null, "Presets": null }""");

        Assert.NotNull(settings.Points);
        Assert.NotNull(settings.Presets);
    }
}
