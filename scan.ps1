# Lists nearby Bluetooth LE GAN cubes as JSON: [{ "name": "GANi4_XXXX", "mac": "AA:BB:..." }]
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime]
$null = [Windows.Devices.Bluetooth.BluetoothLEDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$resultType = [Windows.Devices.Enumeration.DeviceInformationCollection, Windows.Devices.Enumeration, ContentType = WindowsRuntime]

$found = @{}
# Start both lookups together; the unpaired one takes about 30 seconds on its own.
$tasks = foreach ($paired in $true, $false) {
    $selector = [Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($paired)
    $asTask.MakeGenericMethod($resultType).Invoke($null, @([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($selector)))
}
foreach ($task in $tasks) {
    if (-not $task.Wait(45000)) { continue }
    foreach ($d in $task.Result) {
        if ($d.Name -match '^(GAN|MG|AiCube)' -and $d.Id -match '-((?:[0-9a-f]{2}:){5}[0-9a-f]{2})$') {
            $found[$Matches[1].ToUpper()] = $d.Name
        }
    }
}
$list = @($found.GetEnumerator() | ForEach-Object { @{ name = $_.Value; mac = $_.Key } })
ConvertTo-Json -InputObject $list -Compress
