using System;
using System.Diagnostics;
using System.Globalization;

internal static class ProcessStartTime
{
    private static int Main(string[] args)
    {
        int pid;
        if (args.Length != 4 || args[0] != "-p" || args[2] != "-o" ||
            args[3] != "lstart=" ||
            !int.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out pid) || pid <= 0)
        {
            return 2;
        }

        try
        {
            using (var process = Process.GetProcessById(pid))
            {
                Console.WriteLine(process.StartTime.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture));
            }
            return 0;
        }
        catch (ArgumentException) { return 1; }
        catch (InvalidOperationException) { return 1; }
        catch (System.ComponentModel.Win32Exception) { return 1; }
    }
}
