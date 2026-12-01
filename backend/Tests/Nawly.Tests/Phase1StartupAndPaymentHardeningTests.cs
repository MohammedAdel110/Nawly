using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Nawly.Abstraction.IServices.Payment;
using Nawly.Abstraction.IServices.Sms;
using Nawly.Persistence.Adapters;
using Nawly.Persistence.ProgramExtensions;
using Nawly.Services;
using Nawly.Web.Extensions;

namespace Nawly.Tests;

public sealed class Phase1StartupAndPaymentHardeningTests
{
    private const string ValidProdConn = "Host=10.0.0.10;Port=5432;Database=nawly_prod;Username=nawly_prod;Password=StrongProdDbPassword_2026!#";
    private const string ValidJwtSecret = "Prod-Jwt-Signing-Secret-With-At-Least-32-Bytes-2026!#";
    private const string ValidCodePepper = "Prod-Hmac-Code-Pepper-With-At-Least-32-Bytes-2026!#";
    private const string ValidStorageSecret = "Prod-Storage-Signing-Key-At-Least-32-Bytes-2026!#";
    private const string ValidSmsEndpoint = "https://sms.provider.example.eg/v1/messages";
    private const string ValidSmsApiKey = "live_sms_api_key_998877665544332211";

    [Fact]
    public void ProductionStartup_WithValidPhase1CodConfig_RegistersHttpSmsAndDisabledPaymentGateway()
    {
        var config = BuildConfig(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = ValidProdConn,
            ["Jwt:SecretKey"] = ValidJwtSecret,
            ["Security:CodePepper"] = ValidCodePepper,
            ["Storage:SigningSecret"] = ValidStorageSecret,
            ["Sms:EndpointUrl"] = ValidSmsEndpoint,
            ["Sms:ApiKey"] = ValidSmsApiKey,
            ["Seeding:EnableDemoData"] = "false",
            ["Payments:OnlinePaymentsEnabled"] = "false"
        });

        var env = new FakeHostEnvironment(Environments.Production);
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton<IHostEnvironment>(env);
        services.AddLogging();

        services.AddPersistenceServices(config, env);
        services.AddApplicationServices(config, env.IsDevelopment());
        services.AddWebSecurityServices(config, env);

        using var provider = services.BuildServiceProvider();
        var sms = provider.GetRequiredService<ISmsSender>();
        var gateway = provider.GetRequiredService<IPaymentGateway>();
        var storage = provider.GetRequiredService<Nawly.Abstraction.IServices.Storage.IFileStorage>();

        Assert.IsType<HttpSmsSender>(sms);
        Assert.IsType<DisabledPaymentGateway>(gateway);
        Assert.IsType<LocalDiskFileStorage>(storage);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("short-secret")]
    [InlineData("Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!")]
    public void NonDevelopment_MissingOrFallbackJwtSecret_ThrowsAtStartup(string? jwtSecret)
    {
        var config = BuildValidProdConfig(overrides => overrides["Jwt:SecretKey"] = jwtSecret);
        var services = new ServiceCollection();

        Assert.Throws<InvalidOperationException>(() =>
            services.AddApplicationServices(config, isDevelopment: false));

        Assert.Throws<InvalidOperationException>(() =>
            services.AddWebSecurityServices(config, new FakeHostEnvironment(Environments.Production)));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("short")]
    [InlineData("Nawly-Internal-HMAC-Code-Pepper-v1-2026")]
    public void NonDevelopment_MissingOrFallbackCodePepper_ThrowsAtStartup(string? pepper)
    {
        var config = BuildValidProdConfig(overrides => overrides["Security:CodePepper"] = pepper);
        var services = new ServiceCollection();

        Assert.Throws<InvalidOperationException>(() =>
            services.AddApplicationServices(config, isDevelopment: false));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("too-short")]
    [InlineData("Nawly-Dev-Storage-Signing-Key-Change-In-Production-2026!")]
    [InlineData("Nawly-Dev-JWT-Signing-Key-Change-In-Production-2026!")]
    public void NonDevelopment_MissingOrFallbackStorageSigningSecret_ThrowsAtStartup(string? storageSecret)
    {
        var config = BuildValidProdConfig(overrides => overrides["Storage:SigningSecret"] = storageSecret);
        var services = new ServiceCollection();

        Assert.Throws<InvalidOperationException>(() =>
            services.AddPersistenceServices(config, new FakeHostEnvironment(Environments.Production)));
    }

    [Fact]
    public void NonDevelopment_UnconfiguredSmsOrNullSmsSender_ThrowsImmediately()
    {
        var missingEndpointConfig = BuildValidProdConfig(overrides => overrides["Sms:EndpointUrl"] = null);
        var missingApiKeyConfig = BuildValidProdConfig(overrides => overrides["Sms:ApiKey"] = null);
        var prodEnv = new FakeHostEnvironment(Environments.Production);

        Assert.Throws<InvalidOperationException>(() =>
            new ServiceCollection().AddPersistenceServices(missingEndpointConfig, prodEnv));

        Assert.Throws<InvalidOperationException>(() =>
            new ServiceCollection().AddPersistenceServices(missingApiKeyConfig, prodEnv));

        Assert.Throws<InvalidOperationException>(() =>
            new NullSmsSender(NullLogger<NullSmsSender>.Instance, prodEnv));
    }

    [Fact]
    public void Production_EnableDemoData_ThrowsAtStartup()
    {
        var config = BuildValidProdConfig(overrides => overrides["Seeding:EnableDemoData"] = "true");
        var prodEnv = new FakeHostEnvironment(Environments.Production);

        Assert.Throws<InvalidOperationException>(() =>
            new ServiceCollection().AddPersistenceServices(config, prodEnv));
    }

    [Fact]
    public void Production_SandboxPaymentGatewayOrUnbackedOnlinePayments_ThrowsAtStartup()
    {
        var prodEnv = new FakeHostEnvironment(Environments.Production);

        // 1. Direct instantiation of SandboxPaymentGateway in Production is blocked
        Assert.Throws<InvalidOperationException>(() =>
            new SandboxPaymentGateway(BuildValidProdConfig(), prodEnv));

        // 2. Pre-registering SandboxPaymentGateway in Production fails DI startup
        var preRegisteredServices = new ServiceCollection();
        preRegisteredServices.AddSingleton<IPaymentGateway>(new SandboxPaymentGateway(BuildValidProdConfig()));
        Assert.Throws<InvalidOperationException>(() =>
            preRegisteredServices.AddPersistenceServices(BuildValidProdConfig(), prodEnv));

        // 3. Enabling OnlinePaymentsEnabled in Production without a live IPaymentGateway fails DI startup
        var enabledWithoutGateway = BuildValidProdConfig(overrides => overrides["Payments:OnlinePaymentsEnabled"] = "true");
        Assert.Throws<InvalidOperationException>(() =>
            new ServiceCollection().AddPersistenceServices(enabledWithoutGateway, prodEnv));
    }

    [Fact]
    public async Task LocalDiskFileStorage_PrivateKycQuotaExceeded_Returns429TooManyRequests()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"nawly_kyc_quota_{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempRoot);
        try
        {
            var config = BuildValidProdConfig(overrides =>
            {
                overrides["Storage:LocalRootPath"] = Path.Combine(tempRoot, "public");
                overrides["Storage:PrivateRootPath"] = Path.Combine(tempRoot, "private");
                overrides["Storage:MaxPrivateKycFileCount"] = "1";
            });

            var storage = new LocalDiskFileStorage(config, new FakeHostEnvironment(Environments.Production));
            byte[] tinyPng = Convert.FromBase64String(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");

            await using var s1 = new MemoryStream(tinyPng);
            var first = await storage.UploadAsync(s1, "id1.png", "image/png", "courier-kyc");
            Assert.True(first.IsSuccess);

            await using var s2 = new MemoryStream(tinyPng);
            var second = await storage.UploadAsync(s2, "id2.png", "image/png", "courier-kyc");
            Assert.True(second.IsFailure);
            Assert.Equal(429, second.Error.StatusCode);
            Assert.Equal("storage.kyc_quota_exceeded", second.Error.Code);
        }
        finally
        {
            if (Directory.Exists(tempRoot))
                Directory.Delete(tempRoot, recursive: true);
        }
    }

    private static IConfiguration BuildValidProdConfig(Action<Dictionary<string, string?>>? mutate = null)
    {
        var values = new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = ValidProdConn,
            ["Jwt:SecretKey"] = ValidJwtSecret,
            ["Security:CodePepper"] = ValidCodePepper,
            ["Storage:SigningSecret"] = ValidStorageSecret,
            ["Sms:EndpointUrl"] = ValidSmsEndpoint,
            ["Sms:ApiKey"] = ValidSmsApiKey,
            ["Seeding:EnableDemoData"] = "false",
            ["Payments:OnlinePaymentsEnabled"] = "false"
        };

        mutate?.Invoke(values);
        return BuildConfig(values);
    }

    private static IConfiguration BuildConfig(Dictionary<string, string?> values)
        => new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private sealed class FakeHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;
        public string ApplicationName { get; set; } = "Nawly.Web";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
