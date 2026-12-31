# Fixed helper, never interprets file content or transcripts as commands.
param([ValidateSet("ocr","speech","battery")][string]$Mode)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
if ($Mode -eq "battery") {
    Add-Type -AssemblyName System.Windows.Forms
    $power = [System.Windows.Forms.SystemInformation]::PowerStatus
    if ($power.BatteryChargeStatus.HasFlag([System.Windows.Forms.BatteryChargeStatus]::NoSystemBattery)) {
        [Console]::Write("No battery reported by Windows.")
    } else {
        [Console]::Write(("{0:P0} battery, AC power {1}." -f $power.BatteryLifePercent, $power.PowerLineStatus))
    }
    exit
}
$inputStream = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($inputStream)
$inputStream.Position = 0
if ($Mode -eq "speech") {
    Add-Type -AssemblyName System.Speech
    $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new()
    try {
        $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
        $engine.SetInputToWaveStream($inputStream)
        # One continuous pass avoids dropping buffered phrases after the first pause.
        Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier phrase
        Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier complete
        $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
        while ($true) {
            $eventRecord = Wait-Event -Timeout 55
            if (!$eventRecord) { throw 'Speech recognition timed out.' }
            Remove-Event -EventIdentifier $eventRecord.EventIdentifier
            if ($eventRecord.SourceIdentifier -eq 'complete') {
                if ($eventRecord.SourceEventArgs.Error) { throw $eventRecord.SourceEventArgs.Error }
                break
            }
            $text = $eventRecord.SourceEventArgs.Result.Text
            if ($text) { [Console]::WriteLine($text) }
        }
    } finally { $engine.Dispose() }
    exit
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1
}
$generic = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
$action = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Resolve-Operation($operation, [Type]$type) {
    $task = $generic.MakeGenericMethod($type).Invoke($null, @($operation))
    return $task.GetAwaiter().GetResult()
}
$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (!$ocr) { throw 'Install a Windows OCR language.' }
function Read-Scan($stream) {
    $stream.Seek(0)
    $decoder = Resolve-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    if ([long]$decoder.PixelWidth * $decoder.PixelHeight -gt 24000000) { throw 'Image too large.' }
    $scale = [Math]::Min(1.0, 2400.0 / [Math]::Max($decoder.PixelWidth,$decoder.PixelHeight))
    $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $transform.ScaledWidth = [Math]::Max(1,[int]($scale * $decoder.PixelWidth))
    $transform.ScaledHeight = [Math]::Max(1,[int]($scale * $decoder.PixelHeight))
    $bitmap = Resolve-Operation ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
        $transform, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
        [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
        $result = Resolve-Operation ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        foreach ($line in $result.Lines) { [Console]::WriteLine($line.Text) }
    } finally { $bitmap.Dispose() }
}
$source = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($inputStream)
if ([Text.Encoding]::ASCII.GetString($inputStream.GetBuffer(),0,5) -eq '%PDF-') {
    $pdf = Resolve-Operation ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($source)) ([Windows.Data.Pdf.PdfDocument])
    if ($pdf.PageCount -gt 30) { throw 'Too many pages.' }
    for ($i = 0; $i -lt $pdf.PageCount; $i++) {
        $page = $pdf.GetPage($i)
        $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
        try {
            $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
            $factor = 1800.0 / [Math]::Max($page.Size.Width, $page.Size.Height)
            $options.DestinationWidth = [Math]::Max(1,[int]($page.Size.Width * $factor))
            $options.DestinationHeight = [Math]::Max(1,[int]($page.Size.Height * $factor))
            $task = $action.Invoke($null, @($page.RenderToStreamAsync($stream,$options)))
            $null = $task.GetAwaiter().GetResult()
            Read-Scan $stream
        } finally { $page.Dispose(); $stream.Dispose() }
    }
} else { Read-Scan $source }
