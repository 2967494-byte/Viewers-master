// Isolated benchmark worker: bounded one-frame JPEG2000 Part 1 decoder.
#define NOMINMAX
#include <openjpeg.h>
#include <windows.h>
#include <psapi.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <vector>
#include <algorithm>
#include <chrono>
struct Input {const unsigned char* data;size_t size,pos=0;};
static OPJ_SIZE_T readBytes(void* dst,OPJ_SIZE_T n,void* user){auto& s=*static_cast<Input*>(user);n=std::min(n,s.size-s.pos);if(!n)return static_cast<OPJ_SIZE_T>(-1);memcpy(dst,s.data+s.pos,n);s.pos+=n;return n;}
static OPJ_OFF_T skipBytes(OPJ_OFF_T n,void* user){auto& s=*static_cast<Input*>(user);if(n<0||static_cast<uint64_t>(n)>s.size-s.pos)return -1;s.pos+=static_cast<size_t>(n);return n;}
static OPJ_BOOL seekBytes(OPJ_OFF_T n,void* user){auto& s=*static_cast<Input*>(user);if(n<0||static_cast<uint64_t>(n)>s.size)return OPJ_FALSE;s.pos=static_cast<size_t>(n);return OPJ_TRUE;}
static void errorMessage(const char* text,void*){fputs(text,stderr);}
int main(int argc,char** argv){
  _setmode(_fileno(stdin),_O_BINARY);_setmode(_fileno(stdout),_O_BINARY);
  const int threads=argc>1?atoi(argv[1]):1;
  for(;;){
    uint32_t size;if(fread(&size,4,1,stdin)!=1)return feof(stdin)?0:2;
    if(size<2||size>32*1024*1024)return 3;
    std::vector<unsigned char> encoded(size);if(fread(encoded.data(),1,size,stdin)!=size)return 4;
    const auto start=std::chrono::steady_clock::now();Input input{encoded.data(),encoded.size()};
    auto codec=opj_create_decompress(OPJ_CODEC_J2K);auto stream=opj_stream_create(65536,OPJ_TRUE);opj_image_t* image=nullptr;
    opj_set_error_handler(codec,errorMessage,nullptr);
    opj_stream_set_user_data(stream,&input,nullptr);opj_stream_set_user_data_length(stream,size);
    opj_stream_set_read_function(stream,readBytes);opj_stream_set_skip_function(stream,skipBytes);opj_stream_set_seek_function(stream,seekBytes);
    opj_dparameters_t params;opj_set_default_decoder_parameters(&params);
    const bool headerOk=opj_setup_decoder(codec,&params)&&opj_codec_set_threads(codec,threads)&&opj_read_header(stream,codec,&image);
    if(!headerOk||!image||image->numcomps!=1||image->comps[0].prec<1||image->comps[0].prec>16||!image->comps[0].w||!image->comps[0].h||uint64_t(image->comps[0].w)*image->comps[0].h>16777216)return 5;
    const bool ok=opj_decode(codec,stream,image)&&opj_end_decompress(codec,stream);
    if(!ok||!image||image->numcomps!=1)return 5;
    auto& c=image->comps[0];if(c.prec<1||c.prec>16||!c.data||uint64_t(c.w)*c.h>16777216)return 6;
    const unsigned bytes=c.prec<=8?1:2;std::vector<unsigned char> raw(size_t(c.w)*c.h*bytes);
    for(size_t i=0;i<size_t(c.w)*c.h;i++){raw[i*bytes]=static_cast<unsigned char>(c.data[i]);if(bytes==2)raw[i*2+1]=static_cast<unsigned char>(static_cast<uint32_t>(c.data[i])>>8);}
    unsigned char header[40]={};uint32_t values[]={c.w,c.h,c.prec,c.sgnd,static_cast<uint32_t>(raw.size())};memcpy(header,values,sizeof(values));
    opj_image_destroy(image);opj_stream_destroy(stream);opj_destroy_codec(codec);
    const double ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count();memcpy(header+24,&ms,8);
    PROCESS_MEMORY_COUNTERS counters{};GetProcessMemoryInfo(GetCurrentProcess(),&counters,sizeof(counters));const uint64_t peak=counters.PeakWorkingSetSize;memcpy(header+32,&peak,8);
    if(fwrite(header,1,40,stdout)!=40||fwrite(raw.data(),1,raw.size(),stdout)!=raw.size()||fflush(stdout))return 7;
  }
}
