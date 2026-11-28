param([Parameter(Mandatory=$true)][string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

public static class F32DiskLoad {
    public static void Run(string file) {
        const int workers = 12, block = 1024 * 1024;
        const long region = 64L * block;
        using (var initial = new FileStream(file, FileMode.CreateNew)) {
            initial.SetLength(workers * region);
        }
        var tasks = new Task[workers];
        var until = DateTime.UtcNow.AddMinutes(8);
        using (var ready = new CountdownEvent(workers)) {
            for (var i = 0; i < workers; i++) {
                int slot = i;
                tasks[i] = Task.Factory.StartNew(() => {
                    var bytes = new byte[block];
                    var random = new Random(slot + 1);
                    random.NextBytes(bytes);
                    using (var stream = new FileStream(file, FileMode.Open, FileAccess.Write,
                               FileShare.ReadWrite, 4096, FileOptions.WriteThrough)) {
                        ready.Signal();
                        while (DateTime.UtcNow < until) {
                            stream.Position = slot * region + random.Next(0, (int)(region / block)) * (long)block;
                            stream.Write(bytes, 0, bytes.Length);
                        }
                    }
                }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
            }
            if (!ready.Wait(TimeSpan.FromSeconds(20))) throw new Exception("Disk writers failed to start.");
            Console.WriteLine("disk-load-ready");
            Task.WaitAll(tasks);
        }
    }
}
'@
[F32DiskLoad]::Run($File)
