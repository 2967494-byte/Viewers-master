// Independent Windows worker. No Electron ABI, UI or third-party viewer code.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0601
#include <windows.h>
#include <psapi.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

static void readExact(void* p, size_t n) { if(std::fread(p,1,n,stdin)!=n)throw std::runtime_error("Incomplete plane command"); }
template<class T> static T readValue(){T v;readExact(&v,sizeof(v));return v;}
struct Mapping {
  HANDLE file=INVALID_HANDLE_VALUE, mapping=nullptr;const unsigned char* data=nullptr;
  ~Mapping(){if(data)UnmapViewOfFile(data);if(mapping)CloseHandle(mapping);if(file!=INVALID_HANDLE_VALUE)CloseHandle(file);}
  void open(const wchar_t* path,uint64_t expected){
    file=CreateFileW(path,GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
    LARGE_INTEGER size{};
    if(file==INVALID_HANDLE_VALUE||!GetFileSizeEx(file,&size)||static_cast<uint64_t>(size.QuadPart)!=expected)throw std::runtime_error("Invalid scalar file");
    mapping=CreateFileMappingW(file,nullptr,PAGE_READONLY,0,0,nullptr);
    if(!mapping)throw std::runtime_error("Cannot map scalar file");
    data=static_cast<const unsigned char*>(MapViewOfFile(mapping,FILE_MAP_READ,0,0,0));
    if(!data)throw std::runtime_error("Cannot access scalar mapping");
  }
};
int wmain(int argc,wchar_t** argv){
  try{
    if(argc!=6)throw std::runtime_error("Expected scalar path, dimensions and type");
    _setmode(_fileno(stdin),_O_BINARY);_setmode(_fileno(stdout),_O_BINARY);
    const uint32_t nx=std::stoul(argv[2]),ny=std::stoul(argv[3]),nz=std::stoul(argv[4]);
    const std::wstring type=argv[5];
    if(!nx||!ny||!nz||nx>65535||ny>65535||nz>65535||(type!=L"int16"&&type!=L"uint16"&&type!=L"int8"&&type!=L"uint8"))throw std::runtime_error("Unsupported scalar layout");
    const size_t width=(type==L"int16"||type==L"uint16")?2:1;
    const int scalarType=type==L"int16"?0:type==L"uint16"?1:type==L"int8"?2:3;
    Mapping source;source.open(argv[1],static_cast<uint64_t>(nx)*ny*nz*width);
    std::vector<double> scale(nz),intercept(nz);
    readExact(scale.data(),nz*sizeof(double));readExact(intercept.data(),nz*sizeof(double));
    for(uint32_t z=0;z<nz;z++)if(!std::isfinite(scale[z])||!std::isfinite(intercept[z]))throw std::runtime_error("Invalid intensity transform");
    const uint32_t ready=0x3156504f;std::fwrite(&ready,4,1,stdout);std::fflush(stdout);
    const auto voxel=[&](uint32_t x,uint32_t y,uint32_t z){
      const size_t i=(static_cast<size_t>(z)*ny+y)*nx+x;
      const double raw=scalarType==0?reinterpret_cast<const int16_t*>(source.data)[i]:scalarType==1?reinterpret_cast<const uint16_t*>(source.data)[i]:scalarType==2?reinterpret_cast<const int8_t*>(source.data)[i]:source.data[i];
      return raw*scale[z]+intercept[z];
    };
    while(true){
      uint32_t op=0;if(std::fread(&op,4,1,stdin)!=1)break;if(op==0)break;
      if(op==2){PROCESS_MEMORY_COUNTERS counters{};counters.cb=sizeof(counters);
        if(!GetProcessMemoryInfo(GetCurrentProcess(),&counters,sizeof(counters)))throw std::runtime_error("Memory metrics unavailable");
        const uint64_t values[3]={static_cast<uint64_t>(counters.WorkingSetSize),static_cast<uint64_t>(counters.PeakWorkingSetSize),static_cast<uint64_t>(counters.PageFaultCount)};
        std::fwrite(values,sizeof(values),1,stdout);std::fflush(stdout);continue;}
      if(op!=1&&op!=3)throw std::runtime_error("Unknown plane command");
      const uint32_t w=readValue<uint32_t>(),h=readValue<uint32_t>(),slab=readValue<uint32_t>(),projection=readValue<uint32_t>(),linear=readValue<uint32_t>();
      if(!w||!h||w>4096||h>4096||!slab||slab>512||static_cast<uint64_t>(w)*h*slab>64000000||projection>2||linear>1)throw std::runtime_error("Invalid plane request");
      double origin[3]{},u[3]{},v[3]{},n[3]{};
      // CPR supplies one physical ray frame per column. It uses the same scalar
      // mapping and interpolator as MPR, with no unfolded intermediate volume.
      std::vector<double> columns;
      double background=std::numeric_limits<double>::quiet_NaN();
      if(op==1){
        readExact(origin,24);readExact(u,24);readExact(v,24);readExact(n,24);background=readValue<double>();
        if(!std::isfinite(background))throw std::runtime_error("Invalid background");
        for(int k=0;k<3;k++)if(!std::isfinite(origin[k])||!std::isfinite(u[k])||!std::isfinite(v[k])||!std::isfinite(n[k]))throw std::runtime_error("Invalid plane coordinates");
      }else{
        columns.resize(static_cast<size_t>(w)*9);readExact(columns.data(),columns.size()*sizeof(double));
        for(double value:columns)if(!std::isfinite(value))throw std::runtime_error("Invalid CPR coordinates");
      }
      const auto sample=[&](double x,double y,double z){
        if(!std::isfinite(x)||!std::isfinite(y)||!std::isfinite(z))return background;
        // Round-off in patient-to-voxel transforms must not erase edge pixels.
        const double epsilon=op==3?1e-5:1e-7;
        if(x>=-epsilon&&x<=nx-1.0+epsilon)x=std::clamp(x,0.0,nx-1.0);
        if(y>=-epsilon&&y<=ny-1.0+epsilon)y=std::clamp(y,0.0,ny-1.0);
        if(z>=-epsilon&&z<=nz-1.0+epsilon)z=std::clamp(z,0.0,nz-1.0);
        if(x<0||y<0||z<0||x>nx-1.0||y>ny-1.0||z>nz-1.0)return background;
        if(!linear)return voxel(static_cast<uint32_t>(std::floor(x+0.5)),static_cast<uint32_t>(std::floor(y+0.5)),static_cast<uint32_t>(std::floor(z+0.5)));
        const uint32_t x0=static_cast<uint32_t>(x),y0=static_cast<uint32_t>(y),z0=static_cast<uint32_t>(z);
        const uint32_t x1=std::min(x0+1,nx-1),y1=std::min(y0+1,ny-1),z1=std::min(z0+1,nz-1);
        const double fx=x-x0,fy=y-y0,fz=z-z0;
        const double a=(1-fy)*((1-fx)*voxel(x0,y0,z0)+fx*voxel(x1,y0,z0))+fy*((1-fx)*voxel(x0,y1,z0)+fx*voxel(x1,y1,z0));
        const double b=(1-fy)*((1-fx)*voxel(x0,y0,z1)+fx*voxel(x1,y0,z1))+fy*((1-fx)*voxel(x0,y1,z1)+fx*voxel(x1,y1,z1));
        return (1-fz)*a+fz*b;
      };
      std::vector<float> pixels(static_cast<size_t>(w)*h);
      for(uint32_t y=0;y<h;y++)for(uint32_t x=0;x<w;x++){
        const double* co=op==3?columns.data()+static_cast<size_t>(x)*9:origin;
        const double* cv=op==3?co+3:v;
        const double* cn=op==3?co+6:n;
        const double dx=op==1?x*u[0]:0,dy=op==1?x*u[1]:0,dz=op==1?x*u[2]:0;
        double value=projection==1?-std::numeric_limits<double>::infinity():projection==2?std::numeric_limits<double>::infinity():0;
        uint32_t valid=0;
        for(uint32_t s=0;s<slab;s++){
          const double t=static_cast<double>(s)-(slab-1.0)/2;
          const double current=sample(co[0]+dx+y*cv[0]+t*cn[0],co[1]+dy+y*cv[1]+t*cn[1],co[2]+dz+y*cv[2]+t*cn[2]);
          if(!std::isfinite(current))continue;
          valid++;
          if(projection==1)value=std::max(value,current);else if(projection==2)value=std::min(value,current);else value+=current;
        }
        pixels[static_cast<size_t>(y)*w+x]=static_cast<float>(valid?(projection==0?value/valid:value):background);
      }
      const uint32_t bytes=static_cast<uint32_t>(pixels.size()*sizeof(float));
      if(std::fwrite(&bytes,4,1,stdout)!=1||std::fwrite(pixels.data(),1,bytes,stdout)!=bytes)throw std::runtime_error("Plane output failed");
      std::fflush(stdout);
    }
    return 0;
  }catch(const std::exception& error){std::fprintf(stderr,"%s\n",error.what());return 1;}
}
