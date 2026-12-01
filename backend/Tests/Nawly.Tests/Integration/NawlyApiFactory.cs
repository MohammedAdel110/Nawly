using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Persistence.Contexts;
using Nawly.Shared.Common.Results;
using Nawly.Web;
using Npgsql;

namespace Nawly.Tests.Integration;

public sealed class CapturingSmsSender : ISmsSender
{
    private readonly ConcurrentDictionary<string, string> _latestCodesByPhoneAndPurpose = new(StringComparer.OrdinalIgnoreCase);

    public bool SimulateFailure { get; set; }

    public Task<Result> SendAsync(
        string phoneNumber,
        string templateId,
        IReadOnlyDictionary<string, string> parameters,
        string purpose,
        CancellationToken ct = default)
    {
        if (SimulateFailure)
            return Task.FromResult(Result.Failure(Nawly.Shared.Common.Results.Error.Unprocessable("sms.gateway_rejected", "Simulated SMS gateway outage.")));

        if (parameters.TryGetValue("code", out var code))
        {
            _latestCodesByPhoneAndPurpose[$"{phoneNumber}|{purpose}"] = code;
            _latestCodesByPhoneAndPurpose[phoneNumber] = code;
        }

        return Task.FromResult(Result.Success());
    }

    public string? GetLatestOtp(string e164Phone, string? purpose = null)
    {
        if (!string.IsNullOrWhiteSpace(purpose) &&
            _latestCodesByPhoneAndPurpose.TryGetValue($"{e164Phone}|{purpose}", out var exact))
        {
            return exact;
        }

        return _latestCodesByPhoneAndPurpose.TryGetValue(e164Phone, out var fallback) ? fallback : null;
    }
}

public sealed class NawlyApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly string _testDatabaseName = $"nawly_it_{Guid.NewGuid():N}"[..24];
    private readonly string _tempStorageRoot = Path.Combine(Path.GetTempPath(), $"nawly_it_storage_{Guid.NewGuid():N}");
    private string _testConnectionString = string.Empty;

    public string PublicUploadsPath => Path.Combine(_tempStorageRoot, "public");
    public string PrivateUploadsPath => Path.Combine(_tempStorageRoot, "private");
    public CapturingSmsSender SmsSender { get; } = new();

    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(namingPolicy: null, allowIntegerValues: false) }
    };

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        var webProjectDir = ResolveWebProjectDirectory();
        var devConfig = new ConfigurationBuilder()
            .SetBasePath(webProjectDir)
            .AddJsonFile("appsettings.json", optional: true)
            .AddJsonFile("appsettings.Development.json", optional: true)
            .AddUserSecrets<Program>(optional: true)
            .AddEnvironmentVariables()
            .Build();

        var baseConn = devConfig.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("DefaultConnection not found for integration test setup.");

        var csb = new NpgsqlConnectionStringBuilder(baseConn)
        {
            Database = _testDatabaseName,
            Pooling = false
        };
        _testConnectionString = csb.ConnectionString;

        Directory.CreateDirectory(PublicUploadsPath);
        Directory.CreateDirectory(PrivateUploadsPath);

        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:DefaultConnection", _testConnectionString);
        builder.UseSetting("Seeding:EnableDemoData", "true");
        builder.UseSetting("Storage:LocalRootPath", PublicUploadsPath);
        builder.UseSetting("Storage:PrivateRootPath", PrivateUploadsPath);
        builder.UseSetting("Jwt:SecretKey", devConfig["Jwt:SecretKey"] ?? "Nawly-IntegrationTest-Jwt-Signing-Key-Min32Bytes-2026!");
        builder.UseSetting("Security:CodePepper", devConfig["Security:CodePepper"] ?? "Nawly-IntegrationTest-Code-Pepper-Min32Bytes-2026!");
        builder.UseSetting("Storage:SigningSecret", devConfig["Storage:SigningSecret"] ?? "Nawly-IntegrationTest-Storage-Key-Min32Bytes-2026!");

        builder.ConfigureTestServices(services =>
        {
            // Remove background timer workers during integration tests so they don't race DB disposal
            var hostedDescriptors = services
                .Where(d => d.ServiceType == typeof(IHostedService) &&
                            d.ImplementationType?.Namespace?.StartsWith("Nawly.Web.Workers", StringComparison.Ordinal) == true)
                .ToList();
            foreach (var d in hostedDescriptors)
                services.Remove(d);

            services.Replace(ServiceDescriptor.Singleton<ISmsSender>(SmsSender));
        });
    }

    public Task InitializeAsync()
    {
        // Trigger host startup + migrations + SeederAsync once before tests run
        _ = Server;
        return Task.CompletedTask;
    }

    public new async Task DisposeAsync()
    {
        try
        {
            using var scope = Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<NawlyDbContext>();
            await db.Database.EnsureDeletedAsync();
        }
        catch
        {
            // Ignore cleanup failure if test DB was never created
        }

        try
        {
            if (Directory.Exists(_tempStorageRoot))
                Directory.Delete(_tempStorageRoot, recursive: true);
        }
        catch
        {
            // Ignore cleanup failure on temp test uploads directory
        }

        await base.DisposeAsync();
    }

    private static string ResolveWebProjectDirectory()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "Nawly.Web", "Nawly.Web.csproj");
            if (File.Exists(candidate))
                return Path.Combine(dir.FullName, "Nawly.Web");

            var nested = Path.Combine(dir.FullName, "backend", "Nawly.Web", "Nawly.Web.csproj");
            if (File.Exists(nested))
                return Path.Combine(dir.FullName, "backend", "Nawly.Web");

            dir = dir.Parent;
        }

        throw new DirectoryNotFoundException("Could not locate Nawly.Web project directory.");
    }
}
