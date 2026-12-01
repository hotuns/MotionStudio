// Playback on the selected physical controller's Windows audio endpoint.
#include <windows.h>
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>
#include <ks.h>
#include <ksmedia.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

using Microsoft::WRL::ComPtr;
using Matches = bool (*)(const wchar_t*, size_t, const unsigned char*);

// All objects, including COM initialization, belong to one render thread.
struct Speaker {
    ComPtr<IAudioClient> client;
    ComPtr<IAudioRenderClient> render;
    UINT32 capacity = 0;
    WORD channels = 0;
    bool front = false;
    bool grips = false;
    bool playing = false;
};

extern "C" HRESULT ms_speaker_open(const unsigned char* container, Matches matches, bool front, bool grips, Speaker** out) {
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr)) return hr;
    // Balance COM after releasing every local interface, including on failure.
    struct Scope { bool owned = true; ~Scope() { if (owned) CoUninitialize(); } } apartment;
    ComPtr<IMMDeviceEnumerator> enumerator;
    hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumerator));
    if (FAILED(hr)) return hr;
    ComPtr<IMMDeviceCollection> devices;
    hr = enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices);
    if (FAILED(hr)) return hr;
    UINT count = 0;
    hr = devices->GetCount(&count);
    if (FAILED(hr)) return hr;
    for (UINT i = 0; i < count; ++i) {
        ComPtr<IMMDevice> device;
        LPWSTR id = nullptr;
        if (FAILED(devices->Item(i, &device)) || FAILED(device->GetId(&id))) continue;
        bool selected = matches(id, wcslen(id), container);
        CoTaskMemFree(id);
        if (!selected) continue;
        std::unique_ptr<Speaker> s(new(std::nothrow) Speaker);
        if (!s) return E_OUTOFMEMORY;
        hr = device->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, &s->client);
        if (FAILED(hr)) return hr;
        WAVEFORMATEX* mix = nullptr;
        hr = s->client->GetMixFormat(&mix);
        if (FAILED(hr)) return hr;
        s->channels = mix->nChannels;
        CoTaskMemFree(mix);
        if (s->channels != 2 && s->channels != 4) continue;
        if (grips && s->channels != 4) continue;
        s->front = front;
        s->grips = grips;
        WAVEFORMATEXTENSIBLE format{};
        format.Format = { WAVE_FORMAT_EXTENSIBLE, s->channels, 48000,
            DWORD(48000 * 2 * s->channels), WORD(2 * s->channels), 16, 22 };
        format.Samples.wValidBitsPerSample = 16;
        format.dwChannelMask = s->channels == 4 ? KSAUDIO_SPEAKER_QUAD : KSAUDIO_SPEAKER_STEREO;
        // WAVEFORMATEXTENSIBLE PCM subtype (Windows multimedia GUID base).
        format.SubFormat = { WAVE_FORMAT_PCM, 0, 0x10, {0x80,0,0,0xaa,0,0x38,0x9b,0x71} };
        hr = s->client->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                                   200000, 0, &format.Format, nullptr);
        if (FAILED(hr)) return hr;
        hr = s->client->GetBufferSize(&s->capacity);
        if (FAILED(hr)) return hr;
        hr = s->client->GetService(IID_PPV_ARGS(&s->render));
        if (FAILED(hr)) return hr;
        *out = s.release();
        apartment.owned = false;
        return S_OK;
    }
    return HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
}

extern "C" HRESULT ms_speaker_write(Speaker* s, const unsigned char* pcm, UINT32 frames, float gain, UINT32* used) {
    UINT32 padding = 0;
    HRESULT hr = s->client->GetCurrentPadding(&padding);
    if (FAILED(hr)) return hr;
    *used = (std::min)(frames, s->capacity - (std::min)(padding, s->capacity));
    if (!*used) return S_OK;
    BYTE* buffer = nullptr;
    hr = s->render->GetBuffer(*used, &buffer);
    if (FAILED(hr)) return hr;
    const size_t stride = 2 * s->channels;
    memset(buffer, 0, *used * stride);
    for (UINT32 i = 0; i < *used; ++i) {
        auto* dst = buffer + i * stride;
        const auto* src = pcm + i * 8;
        if (s->front) memcpy(dst, src, 4);
        if (s->grips) {
            int16_t pair[2];
            memcpy(pair, src + 4, sizeof(pair));
            for (auto& sample : pair) {
                sample = static_cast<int16_t>((std::max)(-32768.f, (std::min)(32767.f, sample * gain)));
            }
            memcpy(dst + 4, pair, sizeof(pair));
        }
    }
    hr = s->render->ReleaseBuffer(*used, 0);
    if (FAILED(hr) || s->playing) return hr;
    hr = s->client->Start();
    if (SUCCEEDED(hr)) s->playing = true;
    return hr;
}

extern "C" HRESULT ms_speaker_reset(Speaker* s) {
    if (!s->playing) return S_OK;
    HRESULT hr = s->client->Stop();
    if (FAILED(hr)) return hr;
    s->playing = false;
    return s->client->Reset();
}
extern "C" void ms_speaker_close(Speaker* s) {
    ms_speaker_reset(s);
    delete s;
    CoUninitialize();
}
