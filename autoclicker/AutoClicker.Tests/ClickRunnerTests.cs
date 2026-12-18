using Xunit;

namespace AutoClicker.Tests;

public class ClickRunnerTests
{
    private static readonly Rectangle Screen = new(0, 0, 1920, 1080);

    [Fact]
    public void ZeroJitterReturnsTheSamePoint()
    {
        var origin = new Point(500, 500);

        Assert.Equal(origin, ClickRunner.WithJitter(origin, 0, Screen));
    }

    [Fact]
    public void JitterStaysWithinRange()
    {
        var origin = new Point(500, 500);

        for (var i = 0; i < 500; i++)
        {
            var p = ClickRunner.WithJitter(origin, 5, Screen);
            Assert.InRange(p.X, 495, 505);
            Assert.InRange(p.Y, 495, 505);
        }
    }

    [Fact]
    public void JitterIsClampedToTheScreen()
    {
        var corner = new Point(0, 1079);

        for (var i = 0; i < 500; i++)
        {
            var p = ClickRunner.WithJitter(corner, 20, Screen);
            Assert.InRange(p.X, 0, 1919);
            Assert.InRange(p.Y, 1059, 1079);
        }
    }

    [Fact]
    public void JitterIsClampedOnASecondaryMonitor()
    {
        var left = new Rectangle(-1920, 0, 1920, 1080);
        var edge = new Point(-1, 0);

        for (var i = 0; i < 500; i++)
        {
            var p = ClickRunner.WithJitter(edge, 10, left);
            Assert.InRange(p.X, -11, -1);
            Assert.InRange(p.Y, 0, 10);
        }
    }

    [Fact]
    public void EmptyScreenBoundsSkipClamping()
    {
        var p = ClickRunner.WithJitter(new Point(-50, -50), 3, Rectangle.Empty);

        Assert.InRange(p.X, -53, -47);
        Assert.InRange(p.Y, -53, -47);
    }
}
